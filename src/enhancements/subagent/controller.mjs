import { walkValues } from '../shared/messages.mjs';
import { composerIndicator, panelTargets } from './panel.mjs';
import { indicatorTemplate, mountRing, renderer } from './ring.mjs';

export function controller(readTokenUsage, schedule) {
  const visibility = new ResizeObserver(schedule);
  const observed = new Set(), active = new Map(), completed = new Map();
  let runtime, template, disposed = false;

  function release(entry) {
    clearTimeout(entry.timer);
    entry.ring?.dispose();
    active.delete(entry.title);
  }

  // 每行单独合并刷新，已结束的任务在列表与详情之间复用最后一次读数。
  async function refresh(entry) {
    clearTimeout(entry.timer);
    if (entry.pending) {
      entry.again = true;
      return;
    }
    entry.pending = true;
    try {
      const result = await readTokenUsage({ threadId: entry.threadId, subagent: true });
      if (active.get(entry.title) !== entry) return;
      if (result?.window) {
        entry.usage = result.window;
        if (!result.running && entry.status !== 'active') completed.set(entry.threadId, entry.usage);
        schedule();
      }
      if (entry.status === 'active' || (!entry.list && (!result || result.running))) {
        entry.timer = setTimeout(() => void refresh(entry), 2500);
      }
    } catch (error) {
      if (active.get(entry.title) === entry) console.warn('[OpenCodex] subagent', error.message);
    } finally {
      entry.pending = false;
      if (active.get(entry.title) === entry && entry.again) {
        entry.again = false;
        void refresh(entry);
      }
    }
  }

  function render() {
    if (!runtime) return;
    if (!template) {
      const fiber = composerIndicator();
      if (!fiber) return;
      template = indicatorTemplate(fiber);
    }
    // React Activity 会保留隐藏的面板，只为可见名称挂载和刷新信息环。
    const targets = panelTargets();
    for (const title of observed) {
      if (targets.has(title)) continue;
      visibility.unobserve(title);
      observed.delete(title);
    }
    for (const [title, entry] of active) {
      if (targets.get(title)?.threadId !== entry.threadId || !title.getClientRects().length) release(entry);
    }
    for (const [title, target] of targets) {
      if (!observed.has(title)) {
        visibility.observe(title);
        observed.add(title);
      }
      if (!title.getClientRects().length) continue;
      let entry = active.get(title);
      if (!entry) {
        entry = target;
        active.set(title, entry);
        if (entry.status === 'active') completed.delete(entry.threadId);
        entry.usage = completed.get(entry.threadId);
        if (!entry.usage) void refresh(entry);
      } else if (entry.status !== target.status) {
        entry.status = target.status;
        completed.delete(entry.threadId);
        void refresh(entry);
      }
      if (!entry.usage) continue;
      if (entry.ring?.slot.parentNode !== title) {
        entry.ring?.dispose();
        entry.ring = mountRing(entry, runtime, template);
      }
      entry.ring.render(entry.usage);
    }
  }

  return {
    async start() {
      runtime = await renderer();
      if (!disposed) schedule();
    },
    observe(value) {
      if (!active.size && !completed.size) return;
      walkValues(value, item => {
        if (!['thread/tokenUsage/updated', 'turn/started', 'turn/completed'].includes(item.method)) return;
        const id = item.params?.threadId;
        completed.delete(id);
        for (const entry of active.values()) {
          if (entry.threadId !== id) continue;
          clearTimeout(entry.timer);
          entry.timer = setTimeout(() => void refresh(entry), 650);
        }
      });
    },
    render,
    dispose() {
      disposed = true;
      visibility.disconnect();
      observed.clear();
      for (const entry of active.values()) release(entry);
      completed.clear();
    }
  };
}
