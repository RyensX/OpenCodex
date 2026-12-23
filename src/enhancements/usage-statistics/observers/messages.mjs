import { walkValues } from '../../shared/messages.mjs';
import { rememberMessage } from '../shared/deduplication.mjs';

const notifications = ['item/started', 'item/completed', 'turn/started', 'turn/completed'];

// 仅在用户消息进入会话后计数。排队、重放和同一轮中的追加消息按消息标识区分。
export function trackMessages(forHost, notify) {
  const web = new Set();
  // 旧版同一会话可以连续追加多条消息，每个提交只消费一次。
  const pending = new Map();
  const reported = new Set();
  let enabled = false;
  let subscription;

  function submitted(id) {
    if (!enabled) return;
    rememberMessage(web, id);
  }

  function outgoing(value) {
    if (!enabled) return;
    const request = value?.request;
    if (request?.method !== 'turn/start' && request?.method !== 'turn/steer') return;
    const thread = request.params?.threadId;
    if (thread) pending.set(thread, (pending.get(thread) ?? 0) + 1);
  }

  function observe(value) {
    if (!enabled) return;
    walkValues(value, ({ method, params }) => {
      if (!notifications.includes(method) || !params?.threadId) return;
      const items = params.item ? [params.item] : params.turn?.items ?? [];
      for (const item of items) {
        if (item?.type !== 'userMessage') continue;
        // 内部任务通常没有客户端提交 ID，旧版仅接受本机显式提交的会话。
        const id = item.clientId ?? item.clientUserMessageId;
        const key = id || item.id;
        if (!key || reported.has(key)) continue;
        const remaining = pending.get(params.threadId) ?? 0;
        if (!id && !remaining && !web.has(key)) continue;
        if (remaining > 1) pending.set(params.threadId, remaining - 1);
        else pending.delete(params.threadId);
        rememberMessage(reported, key);
        notify({ key, clientType: web.has(key) ? 'web' : 'desktop' });
      }
      if (method === 'turn/completed') pending.delete(params.threadId);
    });
  }

  function enable(next) {
    if (enabled === next) return;
    enabled = next;
    if (!enabled) {
      web.clear();
      pending.clear();
      reported.clear();
      subscription?.then(ticket => ticket?.[Symbol.dispose]?.());
      subscription = undefined;
      return;
    }
    // 新版宿主通过管理器发布事件。旧版的通知由公共入口接收。
    if (forHost) {
      const hostId = 'local';
      const ticket = forHost(hostId).subscribe({
        type: 'notification', key: { hostId }, methods: notifications, listener: observe
      });
      subscription = Promise.resolve(ticket);
    }
  }
  return { enable, submitted, outgoing, observe };
}
