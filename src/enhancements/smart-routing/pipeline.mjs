import { t } from '../i18n.mjs';
import { submission, applySubmission } from './submissions.mjs';
import { AutoRouter, AUTO_MODEL, chooseRoute, resolveEffort } from './logic.mjs';
import { walkValues } from '../shared/messages.mjs';
import { ModelClassifier } from './classifier.mjs';

// 提交管线持有分类、去重和轮次关联，保留各协议入口现有的选路规则。
export function routingPipeline(initial, { send, publishRoute, schedule, routingAdapter }, createView) {
  let disposed = false;
  // 生成状态只来自实时事件，重放历史调度记录时不重新显示生成提示。
  const activeTurns = new Map();
  const routes = new Map(),
    pendingRoutes = new Map(),
    rpcRoutes = new Map(),
    rpcJobs = new Map();
  const routeKey = (value) => JSON.stringify([value.hostId, value.threadId, value.turnId]);
  const requestKey = (value) =>
    JSON.stringify([value.hostId, value.request?.id ?? value.message?.id]);
  let settings = initial;
  const router = new AutoRouter(initial, sessionStorage);
  const classifier = new ModelClassifier(send, routingAdapter?.forHost ? 20000 : 45000, routingAdapter?.forHost);
  const catalogs = new Map();
  // Web 只委托选路，实际消息仍由原来的客户端提交。
  async function selectRoute({hostId, threadId, text}) {
    if (routingAdapter?.selectRoute) return routingAdapter.selectRoute({hostId, threadId, text});
    // 远程宿主的可用模型与本机可能不同，按宿主保存目录。
    let catalog = catalogs.get(hostId);
    if (!catalog?.length) {
      const page = await classifier.request(hostId, 'model/list', {includeHidden: true, limit: 100}, 4000);
      catalog = page.data.filter(item => item.model !== AUTO_MODEL);
      catalogs.set(hostId, catalog);
    }
    const request = {hostId, request: {method: 'turn/start', params: {threadId, input: [{type: 'text', text}]}}};
    return settings.classification?.mode === 'model'
      ? classifier.classify(request, settings, catalog)
      : chooseRoute(text, settings.routing, catalog);
  }
  const view = createView(router, schedule);
  return {
    selectRoute,
    // 启动器只展示本机可选模型，不把虚拟 Auto 选项写回调度档位。
    async listModels() {
      const models = [];
      let cursor;
      do {
        const page = await classifier.request('local', 'model/list', { cursor, limit: 100, includeHidden: false });
        // 将强度信息随模型一并传给启动器，避免再次查询。
        for (const { model, isDefault, supportedReasoningEfforts, defaultReasoningEffort } of page.data) {
          if (model !== AUTO_MODEL) models.push({ model, isDefault, supportedReasoningEfforts, defaultReasoningEffort });
        }
        cursor = page.nextCursor;
      } while (cursor);
      return models;
    },
    update(value) {
      settings = value;
      router.update(value);
    },
    render() {
      view.render(settings, routes, activeTurns);
    },
    acceptRoute(record) {
      if (!record?.threadId || !record?.turnId) return;
      routes.set(routeKey(record), record);
      if (routes.size > 1000) routes.delete(routes.keys().next().value);
      schedule();
    },
    async prepareSubmission(method, args, encoded = false, hostId) {
      if (disposed) throw Error(t('enhancements.errors.connectionClosed'));
      const info = submission(method, args, encoded);
      if (
        !info ||
        !settings.enhancements.smartRouting ||
        (!router.defaultAuto && !router.threads.has(info.threadId))
      )
        return args;
      info.hostId = hostId || info.hostId;
      const key = info.clientId ? JSON.stringify([info.hostId, info.clientId]) : null;
      let job = key && rpcJobs.get(key);
      if (!job) {
        job = selectRoute({
          hostId: info.hostId, threadId: info.threadId || info.clientId, text: info.text
        }).catch(() => {
          // 目录不可用时优先使用配置的回退模型，否则沿用官方提交参数。
          const config = settings.classification;
          return config?.fallbackModel && config.fallbackModel !== AUTO_MODEL
            ? {
                model: config.fallbackModel,
                effort: resolveEffort(catalogs.get(info.hostId)?.find(item => item.model === config.fallbackModel), config.fallbackEffort),
                autoEffort: config.fallbackEffort === 'auto',
                tier: 'balanced', source: 'fallback'
              }
            : null;
        });
        if (key) {
          rpcJobs.set(key, job);
          if (rpcJobs.size > 200) rpcJobs.delete(rpcJobs.keys().next().value);
        }
      }
      const route = await job;
      if (disposed) throw Error(t('enhancements.errors.connectionClosed'));
      if (!route) return args;
      if (info.clientId) rpcRoutes.set(info.clientId, { ...route, hostId: info.hostId });
      return applySubmission(args, info, route);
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
      if (value?.request?.method === 'turn/start' && router.isAutomatic(value))
        pendingRoutes.set(requestKey(value), {
          ...router.lastRoute,
          hostId: value.hostId,
          threadId: value.request.params.threadId
        });
      schedule();
      return result;
    },
    incoming(value) {
      if (classifier.accept(value)) return null;
      if (value?.type === 'mcp-response') {
        const key = requestKey(value),
          route = pendingRoutes.get(key);
        pendingRoutes.delete(key);
        const turnId = value.message?.result?.turn?.id;
        if (route && turnId) {
          if (value.message.result.turn.status === 'inProgress') activeTurns.set(route.threadId, turnId);
          const record = { ...route, turnId };
          this.acceptRoute(record);
          publishRoute(record);
        }
      }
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
    observe(value) {
      // 真实 RPC 提交通过客户端消息 ID 关联轮次，不按“最近一次任务”猜测。
      walkValues(value, (message) => {
        const params = message.params;
        if (!params?.threadId) return;
        const turnId = params.turnId || params.turn?.id;
        if (turnId && message.method === 'turn/started') activeTurns.set(params.threadId, turnId);
        if (['turn/completed', 'turn/failed', 'turn/interrupted'].includes(message.method)
          && activeTurns.get(params.threadId) === turnId) activeTurns.delete(params.threadId);
        const items = params.item ? [params.item] : params.turn?.items || [];
        for (const item of items) {
          const route = rpcRoutes.get(item?.clientId);
          if (!route || !turnId) continue;
          rpcRoutes.delete(item.clientId);
          const record = { ...route, threadId: params.threadId, turnId };
          this.acceptRoute(record);
          publishRoute(record);
        }
      });
      schedule();
      return value;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      view.stop();
      classifier.dispose();
      activeTurns.clear();
      pendingRoutes.clear();
      rpcRoutes.clear();
      rpcJobs.clear();
      view.clear();
    }
  };
}
