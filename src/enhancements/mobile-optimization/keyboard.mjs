// 当前前端把发送、排队和引导渲染为普通按钮，三者都显式传入 onPreviewClick。
function submissionEditor(button) {
  const root = button.closest('[data-codex-composer-root]');
  if (!root) return;
  const editor = root.querySelector('[contenteditable="true"]');
  if (button.type === 'submit') return editor;

  const keys = Object.keys(button);
  let fiber = button[keys.find(key => key.startsWith('__reactFiber$'))];
  const current = button[keys.find(key => key.startsWith('__reactProps$'))];
  if (fiber?.memoizedProps !== current) fiber = fiber?.alternate;
  for (; fiber && fiber.stateNode !== root; fiber = fiber.return) {
    const props = fiber.memoizedProps;
    if (props?.supportsMorphing && Object.hasOwn(props, 'onPreviewClick')) return editor;
  }
}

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
  let requestedEditor = null;
  const clearRequest = () => {
    requestedEditor = null;
  };
  const pointerDown = event => {
    clearRequest();
    if (!mobile() || !event.isTrusted) return;
    requestedEditor = event.target.closest(editorSelector);
    if (requestedEditor) return;

    const active = document.activeElement;
    if (!active?.matches(editorSelector)) return;
    const button = event.target.closest('button:enabled');
    if (!button || submissionEditor(button) !== active) return;

    // 手动收键盘后编辑器可能仍持有焦点。发送前释放残留焦点，避免再次唤起键盘。
    const keyboardOpen = navigator.virtualKeyboard?.boundingRect.height > 0 ||
      Math.max(restingHeight, innerHeight) - visibleHeight() > 100;
    if (keyboardOpen) event.preventDefault();
    else active.blur();
  };
  const focus = event => {
    const editor = event.target;
    if (!mobile() || !editor.matches(editorSelector)) return;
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
  window.visualViewport?.addEventListener('resize', viewport);
  window.addEventListener('resize', viewport);
  window.addEventListener('orientationchange', viewport);
  return {
    start() {
      document.addEventListener('pointerdown', pointerDown, true);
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
      document.removeEventListener('pointercancel', clearRequest, true);
      document.removeEventListener('click', clearRequest, true);
      document.removeEventListener('focus', focus, true);
      style.remove();
      window.visualViewport?.removeEventListener('resize', viewport);
      window.removeEventListener('resize', viewport);
      window.removeEventListener('orientationchange', viewport);
    }
  };
}
