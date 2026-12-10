import { list, liveScores, recentMode, stableOrder } from './ranking.mjs';
import { walkValues } from '../shared/messages.mjs';

// 旧版直接消费启动快照里的项目顺序，保留其原始数组编码。
export function reorderProjects(root) {
  let changed = false;
  walkValues(root, (snapshot) => {
    if (!Array.isArray(snapshot.globalStateEntries)) return;
    const records = list(snapshot.globalStateEntries);
    const state = Object.fromEntries(records.map(({ key, value }) => [key, value]));
    const order = records.find((entry) => entry.key === 'project-order');
    if (!recentMode(state) || !state['local-projects'] || !Array.isArray(order?.value)) return;
    const entries = list(snapshot.catalogSnapshot?.entries ?? snapshot.catalogEntries) || [];
    const scores = liveScores(
      new Map(Object.entries(state['local-projects'])),
      entries.map((entry, index) => [entry.threadId ?? entry.id ?? index, entry]),
      new Map(Object.entries(state['thread-project-assignments'] ?? {}))
    );
    const current = list(order.value);
    const sorted = stableOrder(current, (id) => scores.get(id) || 0);
    if (sorted.some((id, index) => id !== current[index])) {
      order.value = current === order.value ? sorted : [sorted];
      changed = true;
    }
  });
  return changed;
}
