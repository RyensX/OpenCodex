import { t } from '../i18n.mjs';
import { optionObject, routedMode, routedParams } from './route-params.mjs';
// AppServerManager 的提交入口统一归一化；分类逻辑仍由共享运行时提供。
const methods=new Set(['startConversation','startTurn','startTurnWithOutcome','sendFollowUpMessage','sendMessage','sendQueuedMessageNow']);
export function submission(method,args,encoded=false){
  if(!methods.has(method))return null;
  const list=value=>encoded&&Array.isArray(value)&&Array.isArray(value[0])?value[0]:value;
  const value=args.find(arg=>arg&&typeof arg==='object'&&(
    Array.isArray(arg.input) || Array.isArray(arg.request?.input) || arg.message?.context
  ));
  if(!value)return null;
  const context=value.message?.context || value.request || value;
  const input=list(context.input)||[{type:'text',text:value.message?.text||context.prompt||''}];
  const text=input.filter(item=>item?.type==='text'||item?.type==='input_text').map(item=>item.text||'').join('\n');
  if(!text.trim())return null;
  const clientId=value.clientUserMessageId||value.message?.clientUserMessageId||value.message?.id||context.clientUserMessageId||value.clientMessageId;
  // 续聊 ID 既可能位于消息外层，也可能位于提交上下文中。
  const threadId = value.conversationId || value.threadId || context.conversationId || context.threadId ||
    (typeof args[0] === 'string' ? args[0] : undefined);
  // 创建选项与消息正文是独立参数，草稿 ID 和首条消息 ID 用途不同。
  const clientThreadId = method === 'startConversation'
    ? args.find(arg => typeof arg?.clientThreadId === 'string')?.clientThreadId : undefined;
  const options = optionObject(value.message?.submissionOptions) ?? optionObject(value.options);
  return {method,value,context,input,text,clientId,clientThreadId,threadId,
    hostId:context.hostId || value.hostId || options?.executionHostId || 'local'};
}
export function applySubmission(args, info, route, extendTurnContext) {
  const { value, method } = info;
  let context = info.context;
  if (route) {
    context = routedParams(context, route);
    // 原生 startTurn 会用会话默认模式覆盖只有顶层 model 的请求。
    if (value.request && !optionObject(context.collaborationMode)) context.collaborationMode = routedMode(null, route);
    if (method === 'startConversation' && optionObject(context.config)) {
      context.config = { ...context.config, model: route.model, model_reasoning_effort: route.effort };
    }
  }
  // 续聊的会话 ID 可能在外层消息上，只供插件选取策略，不改写请求字段。
  if (extendTurnContext) context = extendTurnContext(context, info.threadId);
  if (context === info.context) return args;
  let next = context;
  if (value.message) {
    const message = { ...value.message, context };
    next = { ...value, message };
    // 续聊从消息或外层选项读取模式，排队重放则只保留消息自己的提交选项。
    if (route) {
      const saved = optionObject(message.submissionOptions);
      const options = optionObject(value.options);
      const mode = optionObject(info.context.collaborationMode) ?? optionObject(saved?.collaborationMode) ?? options?.collaborationMode;
      const collaborationMode = routedMode(mode, route);
      if (saved) message.submissionOptions = { ...saved, collaborationMode };
      if (options) next.options = { ...options, collaborationMode };
      if (!saved && !options) context.collaborationMode = collaborationMode;
    }
  } else if (value.request) next = { ...value, request: context };
  return args.map(arg => arg === value ? next : arg);
}

// 桌面端在原生回调生成最终请求后应用调度，其他 RPC 引用原样转交。
export function wrapPreparation(method, args, finalize) {
  const index = method === 'sendMessage' ? 1 : method === 'sendQueuedMessageNow' ? 3 : -1;
  const prepare = args[index];
  if (typeof prepare !== 'function') return args;
  const next = args.slice();
  next[index] = async function (...params) {
    return finalize(await Reflect.apply(prepare, this, params));
  };
  return next;
}
// 保留 RPC 调用的释放和失联通知能力，异步分类不会提前派发用户任务。
function deferredCall(prepare, invoke, active) {
  let operation, onCreated, cancelled = false;
  const broken = [];
  const watchCreation = callback => { onCreated = callback; };
  const result = Promise.resolve().then(() => prepare(watchCreation)).then(args => {
    if (cancelled || !active()) throw Error(t('enhancements.errors.resendAfterDisconnect'));
    operation = invoke(args);
    for (const listener of broken) operation?.onRpcBroken?.(listener);
    return operation;
  }).then(value => {
    // 直接读取桌面管理器的创建结果，保持调用方的回调引用和返回值不变。
    if (onCreated && active() && value?.conversationId) onCreated(value.conversationId);
    return value;
  });
  result[Symbol.dispose]=()=>{cancelled=true;operation?.[Symbol.dispose]?.();};
  result.onRpcBroken=listener=>{broken.push(listener);operation?.onRpcBroken?.(listener);};
  return result;
}
export function wrapManager(reference,hostId,prepare,active,cache=new WeakMap()){
  if(cache.has(reference))return cache.get(reference);
  const proxy=new Proxy(reference,{get(target,key){
    if(key==='dup')return ()=>wrapManager(target.dup(),hostId,prepare,active,cache);
    if(key==='getTurnCoordinator')return (...args)=>wrapManager(target.getTurnCoordinator(...args),hostId,prepare,active,cache);
    if(key==='then'){const then=Reflect.get(target,key,target);return typeof then==='function'?(resolve,reject)=>then.call(target,value=>resolve(wrapManager(value,hostId,prepare,active,cache)),reject):undefined;}
    if (methods.has(key)) return (...args) => !active() ? target[key](...args) : deferredCall(
      register => prepare(key, args, false, hostId, register), next => target[key](...next), active
    );
    const value=Reflect.get(target,key,target);
    // RPC 方法本身是可调用引用，读取它的 .bind 会变成远端属性调用。
    return typeof value==='function'&&typeof value.dup!=='function'?Function.prototype.bind.call(value,target):value;
  }});
  cache.set(reference,proxy);return proxy;
}
