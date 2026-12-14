import { t } from '../i18n.mjs';
import { submission, applySubmission } from './submissions.mjs';
import { AutoRouter, AUTO_MODEL } from './logic.mjs';
import { modelSelection } from './selection.mjs';
import { turnRoutes } from './turns.mjs';
import { ModelClassifier } from './classifier.mjs';

// 管线负责提交去重和协议处理顺序，模型选择与轮次关联各自管理状态。
export function routingPipeline(initial, { send, publishRoute, schedule, routingAdapter, extendTurnContext }, createView) {
  let disposed = false;
  const rpcJobs = new Map();
  const turns = turnRoutes(schedule, publishRoute);
  let settings = initial;
  const router = new AutoRouter(initial, sessionStorage);
  const classifier = new ModelClassifier(send, routingAdapter?.forHost ? 20000 : 45000, routingAdapter?.forHost);
  const { selectRoute, listModels, fallback } = modelSelection(classifier, routingAdapter, () => settings);
  const view = createView(router, schedule);
  return {
    selectRoute,
    listModels,
    update(value) {
      settings = value;
      router.update(value);
    },
    render() {
      view.render(settings, turns.routes, turns.activeTurns);
    },
    acceptRoute: turns.acceptRoute,
    async prepareSubmission(method, args, encoded = false, hostId) {
      if (disposed) throw Error(t('enhancements.errors.connectionClosed'));
      const info = submission(method, args, encoded);
      if (!info) return args;
      // 普通模型也可以接收应用上下文，只有选路本身依赖智能调度开关。
      const submit = route => applySubmission(args, info, route, extendTurnContext);
      if (!settings.enhancements.smartRouting || (!router.defaultAuto && !router.threads.has(info.threadId)))
        return submit();
      info.hostId = hostId || info.hostId;
      const key = info.clientId ? JSON.stringify([info.hostId, info.clientId]) : null;
      let job = key && rpcJobs.get(key);
      if (!job) {
        job = selectRoute({
          hostId: info.hostId, threadId: info.threadId || info.clientId, text: info.text
        }).catch(() => fallback(info.hostId));
        if (key) {
          rpcJobs.set(key, job);
          if (rpcJobs.size > 200) rpcJobs.delete(rpcJobs.keys().next().value);
        }
      }
      const route = await job;
      if (disposed) throw Error(t('enhancements.errors.connectionClosed'));
      if (!route) return submit();
      turns.rememberSubmission(info.clientId, route, info.hostId);
      return submit(route);
    },
    async rpcOutgoing(value) {
      const call = Array.isArray(value) && value[0] === 'push' && value[1];
      if (
        !Array.isArray(call) ||
        call[0] !== 'pipeline' ||
        !Array.isArray(call[2]) ||
        !Array.isArray(call[3])
      )
        return value;
      const args = await this.prepareSubmission(call[2].at(-1), call[3], true);
      return args === call[3]
        ? value
        : [value[0], [...call.slice(0, 3), args, ...call.slice(4)], ...value.slice(2)];
    },
    async outgoing(value) {
      if (disposed) throw Error(t('enhancements.errors.connectionClosed'));
      let route;
      if (
        value?.request?.method === 'turn/start' &&
        router.isAutomatic(value) &&
        settings.classification?.mode === 'model'
      )
        route = await classifier.classify(value, settings, router.catalog);
      if (disposed) throw Error(t('enhancements.errors.connectionClosed'));
      const result = router.before(value, route);
      const { method, params } = value?.request ?? {};
      // 旧版直接提交 turn/start，不经过管理器的 prepareSubmission。
      if (method === 'turn/start' && params?.input?.some(item => item?.text?.trim()) && result.message) {
        const request = result.message.request;
        request.params = extendTurnContext(request.params);
      }
      if (value?.request?.method === 'turn/start' && router.isAutomatic(value))
        turns.rememberRequest(value, router.lastRoute);
      schedule();
      return result;
    },
    incoming(value) {
      if (classifier.accept(value)) return null;
      turns.acceptResponse(value);
      const result = router.after(value);
      // Auto 属于增强状态，官方 React 状态始终接收真实模型；卸载无需改写其缓存。
      const payload = result?.message?.result,
        original = value?.message?.result;
      if (payload && result !== value) {
        if (Array.isArray(payload.data))
          payload.data = payload.data.filter((item) => item.model !== AUTO_MODEL);
        if (payload.model === AUTO_MODEL) payload.model = original?.model;
        if (payload.config?.model === AUTO_MODEL)
          payload.config = { ...payload.config, model: original?.config?.model };
      }
      this.observe(result);
      return result;
    },
    observe: turns.observe,
    dispose() {
      if (disposed) return;
      disposed = true;
      view.stop();
      classifier.dispose();
      turns.clear();
      rpcJobs.clear();
      view.clear();
    }
  };
}
