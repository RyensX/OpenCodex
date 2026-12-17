import { walkValues } from '../shared/messages.mjs';
import { isUsageId } from '../shared/threads.mjs';

// 将宿主消息转换为线程刷新通知，只有用量事件携带缓存数据。
export function observeContext(value, notify) {
  walkValues(value, (item) => {
    const refreshEvent = item.method === 'thread/tokenUsage/updated' || item.method === 'turn/completed'
      || item.method === 'thread/compacted'
      || (item.method === 'item/completed' && item.params?.item?.type === 'contextCompaction');
    if (!refreshEvent || !isUsageId(item.params?.threadId)) return;
    const threadId = item.params.threadId.toLowerCase();
    // 宿主已累计整个会话的用量，重复通知直接覆盖。
    const total = item.params.tokenUsage?.total;
    if (total?.inputTokens > 0 && Number.isFinite(total.cachedInputTokens)) {
      notify(threadId, { input: total.inputTokens, cached: total.cachedInputTokens });
    } else notify(threadId);
  });
}
