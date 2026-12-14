import { observeViewport } from '../shared/viewport-events.mjs';
import { viewportStyle } from './viewport.mjs';

// WebKit 的视口变化和窗口方向变化共用同一个刷新入口。
export default function iosViewport({ settings }) {
  const style = viewportStyle();
  let enabled = settings.enhancements.iosViewport;
  const refresh = () => style.refresh(enabled);
  const disconnect = observeViewport(refresh);
  return {
    start() {
      style.mount();
      refresh();
    },
    update(next) {
      enabled = next.enhancements.iosViewport;
      refresh();
    },
    dispose() {
      disconnect();
      style.dispose();
    }
  };
}
