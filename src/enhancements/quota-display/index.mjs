import { quotaView } from './view.mjs';

// 初次装配和重新启用共享视图生命周期。
export default function quotaDisplay({ settings, schedule }) {
  const view = quotaView(schedule);
  let enabled = settings.enhancements.quotaDisplay !== false;
  return {
    start() {
      if (enabled) view.mount();
    },
    update(settings) {
      const next = settings.enhancements.quotaDisplay !== false;
      if (enabled === next) return;
      enabled = next;
      if (!enabled) view.clear();
      else if (document.body) view.mount();
    },
    render() {
      if (enabled) view.render();
    },
    dispose: view.clear
  };
}
