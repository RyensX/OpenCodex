import { markdownView } from './view.mjs';

// DOM 就绪后再挂载样式，关闭时恢复原文。
export default function markdownDisplay({ settings, schedule }) {
  const view = markdownView(schedule);
  let enabled = settings.enhancements.markdownDisplay !== false;
  let started = false;
  return {
    start() {
      started = true;
      if (enabled) view.show();
    },
    render() {
      if (enabled) view.render();
    },
    update(settings) {
      const next = settings.enhancements.markdownDisplay !== false;
      if (next === enabled) return;
      enabled = next;
      if (started && enabled) view.show();
      else view.clear();
    },
    dispose: view.clear
  };
}
