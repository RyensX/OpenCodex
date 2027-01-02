import { setLocale } from '../i18n.mjs';
import { t } from './i18n.mjs';
import entries from 'enhancements:index';

// 公共运行时只负责注册、生命周期、消息分发和一次一帧的共享渲染。
// 功能契约：update(settings)、dispose()；按需提供 start()、render()、observe(value)。
// start 在 DOM 就绪后执行；observe 接收已过滤的通知；每个功能释放自己创建的资源。
// outgoing 是请求观察钩子；调度专用的异步转换入口保持原有调用次序。
export function enhancements(initial, send, publishRoute, createPlatform) {
  // 桌面和网页只采用启动器下发的语言，设置广播到达后重绘可见增强。
  setLocale(initial.locale);
  let disposed = false,
    scheduled = false;
  const schedule = () => {
    if (!disposed && !scheduled) {
      scheduled = true;
      requestAnimationFrame(render);
    }
  };
  // 各插件只提供本轮新增的上下文，合并时保留宿主和其他插件的指令。
  function extendTurnContext(turn, threadId = turn.threadId ?? turn.conversationId) {
    let additionalContext = turn.additionalContext;
    for (const feature of contributors) {
      const fields = feature.turnContext(turn, threadId);
      if (fields) additionalContext = { ...additionalContext, ...fields };
    }
    return additionalContext === turn.additionalContext ? turn : { ...turn, additionalContext };
  }
  const context = { settings: initial, send, publishRoute, schedule, extendTurnContext };
  const platform = createPlatform(context);
  const common = new Map(entries.map(({ id, create }) => [
    id, create({ ...context, ...platform.provides, id })
  ]));
  const features = [...common.values(), ...(platform.features ?? [])];
  const contributors = features.filter(feature => feature.turnContext);
  // 提交管线优先消费内部消息，普通插件共享其余通知。
  const pipeline = features.find(feature => typeof feature.prepareSubmission === 'function');
  function render() {
    scheduled = false;
    if (disposed) return;
    for (const feature of features) feature.render?.();
  }
  const observer = new MutationObserver(schedule);
  function ready() {
    if (disposed) return;
    for (const feature of features) feature.start?.();
    observer.observe(document.body, { childList: true, subtree: true });
    // 中途附着到已打开的聊天时，也用当前语言绘制已有内容。
    schedule();
  }
  if (document.body) ready();
  else document.addEventListener('DOMContentLoaded', ready, { once: true });
  const observeOthers = (value) => {
    for (const feature of features) if (feature !== pipeline) feature.observe?.(value);
  };
  return {
    feature: id => common.get(id),
    // 返回包装对象表示已接管；保持同步分派，避免复制等操作丢失用户激活。
    localHostCall(path, args) {
      for (const feature of features) {
        const handled = feature.localHostCall?.(path, args);
        if (handled) return handled;
      }
    },
    expose(name, value) {
      for (const feature of features) value = feature.expose?.(name, value) ?? value;
      return value;
    },
    update(value) {
      setLocale(value.locale);
      for (const feature of features) feature.update?.(value);
      schedule();
    },
    acceptRoute(record) {
      pipeline?.acceptRoute(record);
    },
    rpcOutgoing(value, port) {
      return pipeline ? pipeline.rpcOutgoing(value, port) : value;
    },
    async outgoing(value) {
      if (disposed) throw Error(t('enhancements.errors.connectionClosed'));
      for (const feature of features) if (feature !== pipeline) feature.outgoing?.(value);
      return pipeline ? pipeline.outgoing(value) : { message: value };
    },
    incoming(value) {
      // 内部分类响应先由调度消费，避免进入其他功能或本机页面。
      const result = pipeline ? pipeline.incoming(value) : value;
      if (result !== null) observeOthers(result);
      return result;
    },
    observe(value, port) {
      // 仅调度管线使用入站端口关联 RPC 回调，其他插件仍接收原始消息。
      pipeline?.observe(value, port);
      observeOthers(value);
      schedule();
      return value;
    },
    disconnected() {
      this.dispose();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      document.removeEventListener('DOMContentLoaded', ready);
      observer.disconnect();
      for (const feature of features) feature.dispose?.();
    }
  };
}
