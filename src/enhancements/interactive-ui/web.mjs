import { frameLayout, inlineVisualization } from './frame.mjs';

// 注册网页端渲染适配，关闭时恢复官方组件。
export default function interactiveUI({ id, settings }) {
  const style = document.createElement('style');
  style.textContent = frameLayout;
  function dispose() {
    delete globalThis.__ocInlineVisualization;
    style.remove();
  }
  function update(next) {
    if (!next.enhancements[id]) return dispose();
    if (!style.isConnected) document.head.append(style);
    globalThis.__ocInlineVisualization = inlineVisualization;
  }
  update(settings);
  return { update, dispose };
}
