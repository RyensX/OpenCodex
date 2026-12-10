import {
  list,
  liveScores,
  orderKey as key,
  preferencesKey,
  recentMode,
  sortKey,
  stableOrder,
  threadTime
} from './ranking.mjs';
import { walkValues } from '../shared/messages.mjs';

// 项目顺序只发布给当前页面，不写回本机存储；真实偏好与原顺序单独保留。
export function projectOrdering(initial, emit) {
  const marker = crypto.randomUUID(),
    projects = new Map(),
    threads = new Map(),
    assignments = new Map();
  let enabled = initial,
    disposed = false,
    queued = false,
    preferences = {},
    original = null,
    last = null;
  const publish = (value) => {
    const serialized = JSON.stringify(value);
    if (serialized === last) return;
    last = serialized;
    emit({
      type: 'persisted-atom-updated',
      key,
      value,
      deleted: value === null,
      __ocProjectOrder: marker
    });
  };
  function refresh() {
    queued = false;
    if (original === null) return;
    if (!enabled || disposed || !recentMode(preferences)) {
      publish(original);
      return;
    }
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
    publish(stableOrder(values, score));
  }
  const schedule = () => {
    if (!queued && !disposed) {
      queued = true;
      queueMicrotask(refresh);
    }
  };
  function remember(entry) {
    const id = entry.threadId || entry.id;
    if (!id || entry.ephemeral === true) return;
    const previous = threads.get(id);
    threads.set(id, {
      cwd: entry.cwd || previous?.cwd,
      projectId: entry.projectId || previous?.projectId,
      time: Math.max(previous?.time || 0, threadTime(entry))
    });
    if (threads.size > 2000) threads.delete(threads.keys().next().value);
  }
  return {
    // 目录订阅直接传入原生记录，避免反复遍历完整的 RPC 对象图。
    catalog(entries) {
      for (const entry of entries) remember(entry);
      schedule();
    },
    observe(value) {
      if (disposed) return;
      let changed = false;
      walkValues(value, (message) => {
        if (message.__ocProjectOrder === marker) return;
        if (message.type === 'persisted-atom-sync') {
          const state = message.state || {};
          preferences = {
            [sortKey]: state[sortKey],
            [preferencesKey]: state[preferencesKey]
          };
          if (Array.isArray(state[key])) {
            original = [...list(state[key])];
            last = null;
          }
          changed = true;
        }
        if (['persisted-atom-updated', 'persisted-atom-update'].includes(message.type)) {
          if ([sortKey, preferencesKey].includes(message.key)) {
            preferences[message.key] = message.deleted ? undefined : message.value;
            changed = true;
          }
          if (message.key === key) {
            original = message.deleted ? [] : [...list(message.value)];
            last = null;
            changed = true;
          }
        }
        if (Array.isArray(message.globalStateEntries)) {
          for (const entry of list(message.globalStateEntries)) {
            if (entry.key === 'local-projects') {
              projects.clear();
              for (const [id, project] of Object.entries(entry.value || {}))
                projects.set(id, project);
            }
            if (entry.key === 'thread-project-assignments') {
              assignments.clear();
              for (const [id, assignment] of Object.entries(entry.value || {}))
                if (assignment?.projectId) assignments.set(id, assignment);
            }
          }
          changed = true;
        }
        // 会话目录的增量可独立于项目列表到达。
        const entries = message.catalogEntries ?? message.catalogSnapshot?.entries;
        if (Array.isArray(entries)) {
          for (const entry of list(entries)) remember(entry);
          changed = true;
        }
        if (message.thread?.id && message.thread.cwd) {
          remember(message.thread);
          changed = true;
        }
        const p = message.params;
        if (message.method === 'thread/started' && p?.thread) {
          remember(p.thread);
          changed = true;
        }
        if (
          ['turn/started', 'turn/completed'].includes(message.method) &&
          p?.threadId &&
          threads.has(p.threadId)
        ) {
          remember({
            id: p.threadId,
            recencyAt:
              p.startedAtMs ||
              p.completedAtMs ||
              p.turn?.startedAt ||
              p.turn?.completedAt ||
              Date.now()
          });
          changed = true;
        }
      });
      if (changed) schedule();
    },
    update(value) {
      enabled = value;
      schedule();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      refresh();
      projects.clear();
      threads.clear();
      assignments.clear();
    }
  };
}
