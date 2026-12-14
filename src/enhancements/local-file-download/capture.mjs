import { isLinkLongPress } from '../shared/link-press.mjs';
import { fileReference } from './paths.mjs';

// 鼠标、长按和键盘入口统一解析本次菜单的触发位置与文件引用。
export function captureSource(isEnabled, reset, select) {
  const capture = (event) => {
    reset();
    const enabled = isEnabled();
    const touch = isLinkLongPress(event);
    if (!enabled && !touch) return;
    const reference = enabled && fileReference(event.target);
    if (!reference && !touch) return;
    const element = reference?.element ?? event.target;
    const box = element.getBoundingClientRect();
    select({
      element,
      touch,
      file: reference?.file,
      x: event.type === 'contextmenu' ? event.clientX : box.left,
      y: event.type === 'contextmenu' ? event.clientY : box.bottom
    });
  };
  const keyboard = (event) => {
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) capture(event);
    else if (event.key === 'Escape') reset();
  };
  document.addEventListener('pointerdown', reset, true);
  document.addEventListener('contextmenu', capture, true);
  document.addEventListener('keydown', keyboard, true);
  window.addEventListener('blur', reset);
  return () => {
    document.removeEventListener('pointerdown', reset, true);
    document.removeEventListener('contextmenu', capture, true);
    document.removeEventListener('keydown', keyboard, true);
    window.removeEventListener('blur', reset);
  };
}
