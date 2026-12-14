import { t } from '../i18n.mjs';
// AppServerManager 的提交入口统一归一化；分类逻辑仍由共享运行时提供。
const methods=new Set(['startConversation','startTurn','startTurnWithOutcome','sendFollowUpMessage','sendMessage','sendQueuedMessageNow']);
export function submission(method,args,encoded=false){
  if(!methods.has(method))return null;
  const list=value=>encoded&&Array.isArray(value)&&Array.isArray(value[0])?value[0]:value;
  const value=args.find(arg=>arg&&typeof arg==='object'&&(Array.isArray(arg.input)||arg.message?.context));
  if(!value)return null;
  const context=value.message?.context||value;
  const input=list(context.input)||[{type:'text',text:value.message?.text||context.prompt||''}];
  const text=input.filter(item=>item?.type==='text'||item?.type==='input_text').map(item=>item.text||'').join('\n');
  if(!text.trim())return null;
  const clientId=value.clientUserMessageId||value.message?.clientUserMessageId||value.message?.id||context.clientUserMessageId;
  return {value,context,input,text,clientId,threadId:value.conversationId||context.threadId||(typeof args[0]==='string'?args[0]:undefined),hostId:context.hostId||value.hostId||'local'};
}
export function applySubmission(args, info, route, extendTurnContext) {
  let context = info.context;
  if (route) {
    context = { ...context };
    if(context.collaborationMode)context.collaborationMode={...context.collaborationMode,settings:{...context.collaborationMode.settings,model:route.model,reasoning_effort:route.effort}};
    else {context.model=route.model;context.effort=route.effort;}
    if('model' in context)context.model=route.model;
    if('reasoningEffort' in context)context.reasoningEffort=route.effort;
    if('effort' in context)context.effort=route.effort;
    if('firstTurnReasoningEffort' in context)context.firstTurnReasoningEffort=route.effort;
  }
  // 续聊的会话 ID 可能在外层消息上，只供插件选取策略，不改写请求字段。
  if (extendTurnContext) context = extendTurnContext(context, info.threadId);
  if (context === info.context) return args;
  const value=info.value.message?{...info.value,message:{...info.value.message,context}}:context;
  return args.map(arg=>arg===info.value?value:arg);
}
// 保留 RPC 调用的释放和失联通知能力，异步分类不会提前派发用户任务。
function deferredCall(prepare,invoke,active){
  let operation,cancelled=false;const broken=[];
  const result=Promise.resolve().then(prepare).then(args=>{
    if(cancelled||!active())throw Error(t('enhancements.errors.resendAfterDisconnect'));
    operation=invoke(args);for(const listener of broken)operation?.onRpcBroken?.(listener);return operation;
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
    if(methods.has(key))return (...args)=>!active()?target[key](...args):deferredCall(()=>prepare(key,args,false,hostId),next=>target[key](...next),active);
    const value=Reflect.get(target,key,target);
    // RPC 方法本身是可调用引用，读取它的 .bind 会变成远端属性调用。
    return typeof value==='function'&&typeof value.dup!=='function'?Function.prototype.bind.call(value,target):value;
  }});
  cache.set(reference,proxy);return proxy;
}
