import { observeViewport } from '../shared/viewport-events.mjs';
import { submissionEditor } from './composer.mjs';

// 软键盘改变可视区域时，把正在编辑的输入框滚动到可见位置。
export function mobileKeyboard(enabled) {
  const style = document.createElement('style');
  style.dataset.opencodex = 'enhancements';
  style.dataset.ocFeature = 'mobile-keyboard';
  const visibleHeight = () => window.visualViewport?.height ?? innerHeight;
  let restingHeight = innerHeight;
  const mobile = () => enabled && matchMedia('(pointer: coarse)').matches &&
    Math.min(innerWidth, screen.width, screen.height) < 768;
  const editorSelector = '[data-codex-composer-root] [contenteditable="true"]';
  // 原生设置页可能在移动端布局挂载前聚焦搜索框，直接用设置导航标记限定范围。
  const settingsSearch = 'nav:has([data-settings-nav-scroll-container]) input:is([data-sidebar-header-search], [data-sidebar-header-search] *)';
  const focusSelector = `${editorSelector}, ${settingsSearch}`;
  let requestedEditor = null;
  const clearRequest = () => {
    requestedEditor = null;
  };
  const keyboardOpen = () => navigator.virtualKeyboard?.boundingRect.height > 0 ||
    Math.max(restingHeight, innerHeight) - visibleHeight() > 100;
  const predictionPress = event => {
    if (event.target !== requestedEditor) return;
    clearRequest();
    // 手动收起键盘后编辑器可能仍有焦点，仅在键盘已收起时释放。
    if (document.activeElement === event.target && !keyboardOpen()) event.target.blur();
  };
  const pointerDown = event => {
    clearRequest();
    if (!mobile() || !event.isTrusted) return;
    requestedEditor = event.target.closest(focusSelector);
    if (requestedEditor) return;

    const active = document.activeElement;
    if (!active?.matches(editorSelector)) return;
    const button = event.target.closest('button:enabled');
    if (!button || submissionEditor(button) !== active) return;

    // 手动收键盘后编辑器可能仍持有焦点。发送前释放残留焦点，避免再次唤起键盘。
    if (keyboardOpen()) event.preventDefault();
    else active.blur();
  };
  const focus = event => {
    const editor = event.target;
    if (!mobile() || !editor.matches(focusSelector)) return;
    // 只放行直接点按的编辑器。会话切换、节点重建和异步回调都走同一判断。
    const requested = editor === requestedEditor;
    clearRequest();
    if (!requested) editor.blur();
  };
  const refresh = () => {
    style.textContent = enabled
      ? '@media(max-width:760px){[contenteditable=true]{font-size:16px!important}body{scroll-padding-bottom:24px}}'
      : '';
  };
  const viewport = () => {
    if (!document.activeElement?.isContentEditable) restingHeight = innerHeight;
    if (enabled && innerWidth < 760 && document.activeElement?.isContentEditable)
      document.activeElement.scrollIntoView({ block: 'nearest' });
  };
  const disconnect = observeViewport(viewport);
  return {
    start() {
      document.addEventListener('pointerdown', pointerDown, true);
      document.addEventListener('oc-prediction-hint-press', predictionPress, true);
      document.addEventListener('pointercancel', clearRequest, true);
      document.addEventListener('click', clearRequest, true);
      document.addEventListener('focus', focus, true);
      document.head.append(style);
      refresh();
    },
    update(value) {
      if (!value) clearRequest();
      enabled = value;
      refresh();
    },
    dispose() {
      document.removeEventListener('pointerdown', pointerDown, true);
      document.removeEventListener('oc-prediction-hint-press', predictionPress, true);
      document.removeEventListener('pointercancel', clearRequest, true);
      document.removeEventListener('click', clearRequest, true);
      document.removeEventListener('focus', focus, true);
      style.remove();
      disconnect();
    }
  };
}
