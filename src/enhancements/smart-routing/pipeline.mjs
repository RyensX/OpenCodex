import { t } from '../i18n.mjs';
import { routingThreadId, submittedIdentity } from './thread-context.mjs';
import { submission, applySubmission, wrapPreparation } from './submissions.mjs';
import { preparedRequest, routePrepared } from './route-params.mjs';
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
  const router = new AutoRouter(initial, sessionStorage, routingThreadId, submittedIdentity);
  const classifier = new ModelClassifier(send, routingAdapter?.forHost ? 20000 : 45000, routingAdapter?.forHost);
  const { selectRoute, listModels, fallback } = modelSelection(classifier, routingAdapter, () => settings);
  const view = createView(router, schedule);

  // 同一条用户消息可能经过多个提交入口，只执行一次分类。
  function routeForSubmission({ hostId, threadId, clientId, clientThreadId, text }) {
    const key = clientId ? JSON.stringify([hostId, clientId]) : null;
    if (key && rpcJobs.has(key)) return rpcJobs.get(key);
    const job = selectRoute({
      hostId, threadId: threadId || clientThreadId || clientId, text
    }).catch(() => fallback(hostId));
    if (key) {
      rpcJobs.set(key, job);
      if (rpcJobs.size > 200) rpcJobs.delete(rpcJobs.keys().next().value);
    }
    return job;
  }

  // 续聊和队列重放可能在准备阶段恢复会话默认值。按消息 ID 找回该轮选路，
  // 重新挂载后直接发送的队列项则从最终请求取得正文。
  async function finalize(value, encoded, hostId, selected) {
    const request = preparedRequest(value);
    if (!request || disposed || !settings.enhancements.smartRouting) return value;
    const { threadId, clientUserMessageId } = request;
    let route = selected ?? turns.pendingRoute(clientUserMessageId, threadId);
    if (!route) {
      if (!threadId || value.conversationId !== threadId || !router.usesAuto(threadId)) return value;
      const info = submission('startTurn', [request], encoded);
      if (!info) return value;
      info.hostId = hostId || value.executionHostId || info.hostId;
      route = await routeForSubmission(info);
      if (disposed) throw Error(t('enhancements.errors.connectionClosed'));
      turns.rememberSubmission(info.clientId, route, info.hostId, null, threadId);
    }
    return routePrepared(value, route);
  }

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
    async prepareSubmission(method, args, encoded = false, hostId, watchCreation) {
      if (disposed) throw Error(t('enhancements.errors.connectionClosed'));
      const info = submission(method, args, encoded);
      if (!encoded && method === 'sendQueuedMessageNow' && settings.enhancements.smartRouting)
        return wrapPreparation(method, args, value => finalize(value, false, hostId));
      if (!info) return args;
      // 普通模型也可以接收应用上下文，只有选路本身依赖智能调度开关。
      const submit = route => applySubmission(args, info, route, extendTurnContext);
      if (!settings.enhancements.smartRouting) return submit();
      const draft = method === 'startConversation' ? router.draftSelection(info.clientThreadId) : null;
      const automatic = draft ? draft.active : router.usesAuto(info.threadId);
      const onCreated = draft && router.beginCreation(draft);
      if (!automatic && !onCreated) return submit();
      info.hostId = hostId || info.hostId;
      const route = automatic ? await routeForSubmission(info) : null;
      if (disposed) throw Error(t('enhancements.errors.connectionClosed'));
      // 创建结果与首条消息可能乱序到达，交给同一次创建的回调处理。
      if (onCreated) watchCreation?.(threadId => {
        onCreated(threadId);
        schedule();
      });
      turns.rememberSubmission(info.clientId, route, info.hostId, onCreated, info.threadId);
      const next = submit(route);
      return !encoded && route && method === 'sendMessage'
        ? wrapPreparation(method, next, value => finalize(value, false, info.hostId, route))
        : next;
    },
    async rpcOutgoing(value, port) {
      // 网页端传递的是序列化回调引用，在准备结果返回宿主时处理同一请求。
      if (value?.[0] === 'resolve' && preparedRequest(value[2])) {
        const result = await finalize(value[2], true);
        return result === value[2] ? value : [value[0], value[1], result, ...value.slice(3)];
      }
      const call = Array.isArray(value) && value[0] === 'push' && value[1];
      if (
        !Array.isArray(call) ||
        call[0] !== 'pipeline' ||
        !Array.isArray(call[2]) ||
        !Array.isArray(call[3])
      )
        return value;
      const args = await this.prepareSubmission(call[2].at(-1), call[3], true, undefined,
        onCreated => turns.watchCreation(port, call[3], onCreated));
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
