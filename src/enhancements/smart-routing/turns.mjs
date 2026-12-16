import { walkValues } from '../shared/messages.mjs';

// 管理当前挂载内的轮次关联，区分实时生成状态和可回放的调度记录。
export function turnRoutes(schedule, publishRoute) {
  const activeTurns = new Map();
  const routes = new Map(),
    pendingRoutes = new Map(),
    rpcRoutes = new Map();
  // 端口释放后连同该端口的待处理回调一起回收，其他端口的同号回调互不影响。
  let creationCallbacks = new WeakMap();
  const directChannel = {};
  const routeKey = (value) => JSON.stringify([value.hostId, value.threadId, value.turnId]);
  const requestKey = (value) =>
    JSON.stringify([value.hostId, value.request?.id ?? value.message?.id]);

  function acceptRoute(record) {
    if (!record?.threadId || !record?.turnId) return;
    routes.set(routeKey(record), record);
    if (routes.size > 1000) routes.delete(routes.keys().next().value);
    schedule();
  }

  // 网页端按本次 startConversation 导出的回调编号匹配创建结果。
  function acceptCreation(value, port = directChannel) {
    const callbacks = creationCallbacks.get(port);
    if (!callbacks?.size || !Array.isArray(value)) return;
    if (value[0] === 'release') callbacks.delete(value[1]);
    const call = value[1];
    if (value[0] !== 'push' || call?.[0] !== 'pipeline' || call[2]?.length) return;
    const onCreated = callbacks.get(call[1]);
    if (!onCreated) return;
    const result = call[3]?.[0];
    const id = typeof result === 'string' ? result : result?.conversationId;
    if (id) onCreated(id);
    callbacks.delete(call[1]);
  }

  return {
    routes,
    activeTurns,
    acceptRoute,
    watchCreation(port = directChannel, args, onCreated) {
      const options = args.find(item => item?.onSettled || item?.afterConversationCreated);
      const ref = [options?.afterConversationCreated, options?.onSettled].find(item => item?.[0] === 'export');
      if (!ref) return;
      if (!creationCallbacks.has(port)) creationCallbacks.set(port, new Map());
      creationCallbacks.get(port).set(ref[1], onCreated);
    },
    rememberSubmission(clientId, route, hostId, onCreated, threadId) {
      if (clientId && (route || onCreated)) rpcRoutes.set(clientId, { route, hostId, onCreated, threadId });
    },
    pendingRoute(clientId, threadId) {
      const pending = rpcRoutes.get(clientId);
      if (pending && (!pending.threadId || pending.threadId === threadId)) return pending.route;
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
    observe(value, port) {
      acceptCreation(value, port);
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
          const submission = rpcRoutes.get(item?.clientId);
          if (!submission || !turnId) continue;
          rpcRoutes.delete(item.clientId);
          // 首轮沿用原生模型时仍要关联会话，只有实际选路才发布调度记录。
          submission.onCreated?.(params.threadId);
          if (!submission.route) continue;
          const record = { ...submission.route, hostId: submission.hostId, threadId: params.threadId, turnId };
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
      creationCallbacks = new WeakMap();
      rpcRoutes.clear();
    }
  };
}
