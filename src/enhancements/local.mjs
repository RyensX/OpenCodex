import { autoReset } from './auto-reset/index.mjs';
import { wrapManager } from './smart-routing/submissions.mjs';
import { desktopSidebar } from './recent-projects/desktop.mjs';
import { enhancements } from './runtime.mjs';
import { setLocale } from '../i18n.mjs';
import { t } from './i18n.mjs';
import { t as usageText } from './token-usage/i18n.mjs';

// 接入层只识别消息能力；增强业务由网页与客户端共用的运行时处理。
export function mountLocal(objects, settings, owner, publish) {
  const existing=globalThis.__ocEnhancements;
  if(existing?.owner===owner){existing.update(settings);existing.renew();return existing;}
  existing?.dispose();
  setLocale(settings.locale);
  const endpoints=objects.filter(value=>{try{return Object.hasOwn(value,'postMessage')&&['postMessage','getState','setState'].every(key=>typeof value[key]==='function')}catch{return false}});
  const hubs=objects.filter(value=>{try{return !Object.hasOwn(value,'constructor')&&['interceptHostMessages','subscribe','dispatchHostMessage'].every(key=>typeof value[key]==='function')}catch{return false}});
  if(endpoints.length!==1 || hubs.length!==1)throw Error(t('enhancements.errors.messagingInterfaceMissing'));
  const managers=objects.filter(value=>Object.hasOwn(value,'forHost')&&Object.hasOwn(value,'collectAppStateSnapshot'));
  // 新版服务已出现而前端管理器尚未创建时，交由附着流程重试，避免安装不完整入口。
  if(!managers.length&&objects.some(value=>{try{return Object.hasOwn(value,'appServerManagers')&&value.appServerManagers!=null}catch{return false}}))throw Error(t('enhancements.errors.messageManagerNotReady'));
  const endpoint=endpoints[0],hub=hubs[0],descriptor=Object.getOwnPropertyDescriptor(endpoint,'postMessage'),original=endpoint.postMessage;
  let disposed=false,timer;const waiting=new Map();
  let usageSequence = 0;
  const usageRequests = new Map();
  // 桌面与网页共用可见性逻辑，桌面用独立绑定向宿主查询本实例的用量。
  const readUsage = query => new Promise((resolve, reject) => {
    const id = ++usageSequence;
    const timeout = setTimeout(() => {
      usageRequests.delete(id);
      reject(Error(usageText('enhancements.tokenUsage.errors.requestTimeout')));
    }, 10000);
    usageRequests.set(id, { resolve, reject, timeout });
    globalThis.__ocTokenUsage(JSON.stringify({ id, owner, query }));
  });
  // 内部分类请求直接调用原始发送函数，避免重新进入分类入口。
  const sidebar = desktopSidebar(objects) ?? {
    read: () => globalThis.electronBridge?.getInitialSidebarBootstrap?.()
  };
  // 保存未包装的宿主入口，内部分类请求不经过用户消息拦截器。
  const forHost = managers[0]?.forHost.bind(managers[0]);
  const effects=enhancements(settings,message=>original.call(endpoint,message),publish,
    sidebar, undefined, readUsage, (url, version) => {
      // 桌面端交给 Codex 用系统浏览器打开外链。
      original.call(endpoint, { type: 'open-in-browser', url, useExternalBrowser: true });
      globalThis.__ocReleaseOpened(version);
    }, {forHost});
  const fail=(message,error)=>hub.dispatchHostMessage({type:'mcp-response',hostId:message.hostId,message:{id:message.request.id,error:{code:-32000,message:error.message}}});
  const wrapper=function(message){
    if(disposed||message?.type!=='mcp-request')return original.apply(this,arguments);
    const key=JSON.stringify([message.hostId,message.request.id]);waiting.set(key,message);
    void effects.outgoing(message).then(result=>{
      if(disposed)return;
      waiting.delete(key);
      if(result.response)hub.dispatchHostMessage(result.response);else return original.call(endpoint,result.message);
    }).catch(error=>{waiting.delete(key);if(!disposed)fail(message,error);});
  };
  const managerRestores=[];let unsubscribe=()=>{};
  // 安装中途失败时回滚已替换的入口，避免半安装状态留在本机窗口。
  try{
  endpoint.postMessage=wrapper;
    unsubscribe=hub.interceptHostMessages(message=>{
    const result=effects.incoming(message);
    if(result===null)return true;
    if(result!==message)Object.assign(message,result);
    return false;
  });

  // 新版 UI 从 AppServerManager 提交消息，兼容入口与旧 IPC 共用同一运行时。
  for(const manager of managers){
    const saved=Object.getOwnPropertyDescriptor(manager,'forHost'),forHost=manager.forHost;
    const wrapped=function(hostId){return wrapManager(forHost.call(this,hostId),hostId,(...args)=>effects.prepareSubmission(...args),()=>!disposed);};
    manager.forHost=wrapped;managerRestores.push(()=>{if(manager.forHost===wrapped)Object.defineProperty(manager,'forHost',saved);});
  }
  }catch(error){
    if(endpoint.postMessage===wrapper)Object.defineProperty(endpoint,'postMessage',descriptor);
    unsubscribe();for(const restore of managerRestores.reverse())restore();effects.dispose();throw error;
  }
  const runtime={owner,
    // 供启动器按需读取本实例的可选模型。
    listModels: effects.listModels,
    selectRoute: effects.selectRoute,
    autoReset: autoReset(objects),
    subscribeProjectOrder: sidebar?.subscribe,
    update(value){effects.update(value);},
    acceptRoute(record){effects.acceptRoute(record);},
    acceptUsage(id, reply) {
      const request = usageRequests.get(id);
      if (!request) return;
      usageRequests.delete(id);
      clearTimeout(request.timeout);
      if (reply.error) request.reject(Error(reply.error));
      else request.resolve(reply.value);
    },
    renew(){if(disposed)throw Error(t('enhancements.errors.runtimeUnloaded'));clearTimeout(timer);timer=setTimeout(()=>runtime.dispose(),8000);},
    dispose(){
      if(disposed)return;disposed=true;clearTimeout(timer);
      // 先恢复原始入口，再结束尚未发送的分类请求，避免等待中的 UI 悬挂。
      if(endpoint.postMessage===wrapper)Object.defineProperty(endpoint,'postMessage',descriptor);
      unsubscribe();for(const restore of managerRestores)restore();effects.dispose();
      for (const request of usageRequests.values()) {
        clearTimeout(request.timeout);
        request.reject(Error(t('enhancements.errors.runtimeClosed')));
      }
      usageRequests.clear();
      for(const message of waiting.values())fail(message,Error(t('enhancements.errors.resendAfterDisconnect')));
      waiting.clear();if(globalThis.__ocEnhancements===runtime)delete globalThis.__ocEnhancements;
    }
  };
  globalThis.__ocEnhancements=runtime;runtime.renew();return runtime;
}
