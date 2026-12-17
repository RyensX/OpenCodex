import { controller } from './controller.mjs';

// 仅在开关启用且页面就绪时挂载原生上下文环。
export default function subagent({ id, settings, readTokenUsage, schedule }) {
  let enabled = settings.enhancements[id], started = false, panel;
  function sync() {
    if (enabled && started) {
      panel = controller(readTokenUsage, schedule);
      panel.start();
    } else {
      panel?.dispose();
      panel = undefined;
    }
  }
  return {
    start() {
      started = true;
      sync();
    },
    update(next) {
      if (enabled === next.enhancements[id]) return;
      enabled = next.enhancements[id];
      sync();
    },
    observe(value) { panel?.observe(value); },
    render() { panel?.render(); },
    dispose() { panel?.dispose(); }
  };
}
