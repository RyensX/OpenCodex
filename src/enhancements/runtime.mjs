import { setLocale } from '../i18n.mjs';
import { t } from './i18n.mjs';
import { releaseTag } from './release-tag.mjs';
import { smartRouting } from './smart-routing/index.mjs';
import { tokenUsage } from './token-usage/index.mjs';
import { contextDetails } from './context-details/index.mjs';
import { quotaDisplay } from './quota-display/index.mjs';
import { recentProjects } from './recent-projects/index.mjs';
import { mobileOptimization } from './mobile-optimization/index.mjs';
import { iosViewport } from './ios-viewport/index.mjs';
import { localFileDownload } from './local-file-download/index.mjs';
import { markdownDisplay } from './markdown-display/index.mjs';

// 公共运行时只负责注册、生命周期、消息分发和一次一帧的共享渲染。
// 功能契约：update(settings)、dispose()；按需提供 start()、render()、observe(value)。
// start 在 DOM 就绪后执行；observe 接收已过滤的通知；每个功能释放自己创建的资源。
// outgoing 是请求观察钩子；调度专用的异步转换入口保持原有调用次序。
export function enhancements(
  initial,
  send,
  publishRoute = () => {},
  sidebar,
  browserActions,
  readTokenUsage,
  openRelease,
  routingAdapter
) {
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
  const context = { send, publishRoute, schedule, sidebar, routingAdapter };
  const routing = smartRouting(initial, context);
  const features = [
    routing,
    releaseTag(initial, openRelease),
    tokenUsage(initial, { readTokenUsage, schedule }),
    contextDetails(initial, { readTokenUsage, schedule }),
    quotaDisplay(initial, { schedule }),
    markdownDisplay(initial, { schedule }),
    recentProjects(initial, context),
    iosViewport(initial),
    mobileOptimization(initial)
  ];
  // 本机入口不提供浏览器动作，文件下载增强只注册到远程网页。
  if (browserActions) features.push(localFileDownload(initial, browserActions));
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
    for (const feature of features) if (feature !== routing) feature.observe?.(value);
  };
  return {
    // 模型查询沿用调度模块的请求与响应通道。
    listModels: routing.listModels,
    selectRoute: routing.selectRoute,
    expose(name, value) {
      for (const feature of features) value = feature.expose?.(name, value) ?? value;
      return value;
    },
    update(value) {
      setLocale(value.locale);
      for (const feature of features) feature.update(value);
      schedule();
    },
    acceptRoute(record) {
      routing.acceptRoute(record);
    },
    prepareSubmission(...args) {
      return routing.prepareSubmission(...args);
    },
    rpcOutgoing(value) {
      return routing.rpcOutgoing(value);
    },
    async outgoing(value) {
      if (disposed) throw Error(t('enhancements.errors.connectionClosed'));
      for (const feature of features) if (feature !== routing) feature.outgoing?.(value);
      return routing.outgoing(value);
    },
    incoming(value) {
      // 内部分类响应先由调度消费，避免进入其他功能或本机页面。
      const result = routing.incoming(value);
      if (result !== null) observeOthers(result);
      return result;
    },
    observe(value) {
      routing.observe(value);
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
      for (const feature of features) feature.dispose();
    }
  };
}
