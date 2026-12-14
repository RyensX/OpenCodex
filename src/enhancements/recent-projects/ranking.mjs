import { projectRootLength } from './paths.mjs';

// 同步快照和 RPC 对同一列表分别使用普通数组和单层包装。
export const list = (value) => (Array.isArray(value?.[0]) ? value[0] : value);
export const orderKey = 'unified-sidebar-project-order-v1';
export const sortKey = 'codex-sidebar-sort-mode-v1';
export const preferencesKey = 'flat-project-sidebar-preferences-v1';

export function recentMode(state) {
  // 官方未保存偏好时默认按更新时间排序。
  const mode = state[sortKey] ?? state[preferencesKey]?.projectSortMode ?? 'updated_at';
  return mode === 'updated_at' || mode === 'created_at';
}

export function activityTime(value) {
  const number = Number(value) || Date.parse(value) || 0;
  return number > 0 && number < 100000000000 ? number * 1000 : number;
}

export function threadTime(entry) {
  return activityTime(
    entry.sourceRecencyAt ||
      entry.recencyAt ||
      entry.sourceUpdatedAt ||
      entry.updatedAt ||
      entry.sourceCreatedAt ||
      entry.createdAt
  );
}

// 显式归属优先；工作目录同时落在多个项目中时，只更新最深的一层。
export function liveScores(projects, threads, assignments) {
  const scores = new Map(),
    linked = new Map();
  for (const [id, project] of projects) {
    scores.set(id, activityTime(project.updatedAt || project.createdAt));
    if (project.chatGptBacking?.projectId) linked.set(project.chatGptBacking.projectId, id);
  }
  for (const [threadId, thread] of threads) {
    if (thread.ephemeral) continue;
    const id = assignments.get(threadId)?.projectId ?? thread.projectId;
    let selected = projects.has(id) ? id : linked.get(id);
    if (!selected && thread.cwd) {
      let longest = -1;
      for (const [id, project] of projects)
        for (const root of list(project.rootPaths) || []) {
          const length = projectRootLength(thread.cwd, root);
          if (length > longest) {
            selected = id;
            longest = length;
          }
        }
    }
    if (selected)
      scores.set(selected, Math.max(scores.get(selected), thread.time ?? threadTime(thread)));
  }
  return scores;
}

// 相同分数按输入位置排序，避免改变用户已有的相对顺序。
export function stableOrder(values, score) {
  return values
    .map((value, index) => ({ value, index }))
    .sort((a, b) => score(b.value) - score(a.value) || a.index - b.index)
    .map((item) => item.value);
}

// 将本机项目和关联的云端项目归并到同一排序键，保留已有顺序作为同分依据。
export function rankedProjectKeys(original, projects, threads, assignments) {
  const scores = liveScores(projects, threads, assignments);
  const aliases = new Map(),
    keyScores = new Map();
  for (const [id, project] of projects) {
    const canonical = project.chatGptBacking?.projectId
      ? 'chatgpt:project:' + project.chatGptBacking.projectId
      : 'codex:project:' + id;
    aliases.set('codex:project:' + id, canonical);
    aliases.set(canonical, canonical);
    keyScores.set(canonical, Math.max(keyScores.get(canonical) || 0, scores.get(id) || 0));
  }
  const values = [
    ...new Set([...original.map((value) => aliases.get(value) || value), ...keyScores.keys()])
  ];
  const score = (value) => keyScores.get(value) || 0;
  return stableOrder(values, score);
}
