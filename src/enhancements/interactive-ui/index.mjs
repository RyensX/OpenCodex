import { htmlWritesEnabled, threadMode } from './mode.mjs';
import { visualizationContext } from './instructions.mjs';

// 桌面和网页共用触发策略，渲染仍由各端独立处理。
export default function interactiveUI({ id, settings }) {
  return {
    update(next) {
      settings = next;
    },
    turnContext(turn, threadId) {
      if (!settings.enhancements[id]) return;
      // 会话保留触发档位，写入授权始终读取当前设置。
      return visualizationContext(threadMode(settings, threadId), turn, htmlWritesEnabled(settings));
    }
  };
}
