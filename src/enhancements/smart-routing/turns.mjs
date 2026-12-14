import { walkValues } from '../shared/messages.mjs';

// 管理当前挂载内的轮次关联，区分实时生成状态和可回放的调度记录。
export function turnRoutes(schedule, publishRoute) {
  const activeTurns = new Map();
  const routes = new Map(),
    pendingRoutes = new Map(),
    rpcRoutes = new Map();
  const routeKey = (value) => JSON.stringify([value.hostId, value.threadId, value.turnId]);
  const requestKey = (value) =>
    JSON.stringify([value.hostId, value.request?.id ?? value.message?.id]);

  function acceptRoute(record) {
    if (!record?.threadId || !record?.turnId) return;
    routes.set(routeKey(record), record);
    if (routes.size > 1000) routes.delete(routes.keys().next().value);
    schedule();
  }

  return {
    routes,
    activeTurns,
    acceptRoute,
    rememberSubmission(clientId, route, hostId) {
      if (clientId) rpcRoutes.set(clientId, { ...route, hostId });
    },
    rememberRequest(value, route) {
      pendingRoutes.set(requestKey(value), {
        ...route,
        hostId: value.hostId,
        threadId: value.request.params.threadId
      });
    },
    acceptResponse(value) {
      if (value?.type === 'mcp-response') {
        const key = requestKey(value),
          route = pendingRoutes.get(key);
        pendingRoutes.delete(key);
        const turnId = value.message?.result?.turn?.id;
        if (route && turnId) {
          if (value.message.result.turn.status === 'inProgress') activeTurns.set(route.threadId, turnId);
          const record = { ...route, turnId };
          acceptRoute(record);
          publishRoute(record);
        }
      }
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
          acceptRoute(record);
          publishRoute(record);
        }
      });
      schedule();
      return value;
    },
    clear() {
      activeTurns.clear();
      pendingRoutes.clear();
      rpcRoutes.clear();
    }
  };
}
