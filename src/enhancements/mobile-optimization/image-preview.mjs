const preview = '[data-testid="image-preview-dismiss-area"]';
const gallery = '[role="dialog"] [style*="--image-preview-footer-height"]';
const viewer = `:is(${preview}, ${gallery})`;
const zoomed = `${viewer} [data-overflow-viewport][data-zoomed="true"]`;
// 横屏时按短边判断，旋转设备后仍使用同一套预览布局。
const mobile = '(pointer: coarse) and (max-width: 767px), (pointer: coarse) and (max-height: 767px)';
const styles = `
  @media ${mobile} {
    /* 画布脱离文档流后，原生居中布局会把剩下的操作栏推到屏幕中间。 */
    [role="dialog"] div:has(> div > ${preview}) {
      inset: 0 !important;
      padding: 0 !important;
      justify-content: flex-start !important;
    }
    /* 操作栏自带 8px 内边距，贴顶悬浮，保留原生按钮的排列和点击区域。 */
    [role="dialog"]:has(${preview}) [data-testid="viewer-header"],
    ${gallery} [data-testid="viewer-header"] {
      position: absolute !important;
      inset: 0 0 auto !important;
    }
    [role="dialog"] div:has(> ${preview}) {
      display: contents !important;
    }

    /* 图库的切图按钮分列两侧。让中间画布相对整个图库定位，按钮仍在上层。 */
    ${gallery} > div:has([data-image-text-stage]) {
      justify-content: space-between;
    }
    ${gallery} > div:has([data-image-text-stage]) > div:has([data-image-text-stage]),
    [role="dialog"] ${preview} {
      position: absolute !important;
      inset: 8px !important;
      width: auto !important;
      height: auto !important;
    }

    /* 底部页码悬浮，避免挤占画布或让切图按钮偏离垂直中心。 */
    ${gallery} > div:has([data-image-text-stage]) + div,
    [role="dialog"] div:has(> ${preview}) + div {
      position: absolute !important;
      inset: auto 0 0 !important;
    }

    /* 去除查看器为工具栏和页码预留的二次偏移，缩放与拖动共用同一边界。 */
    ${viewer} :is([data-image-text-overflow], [data-image-text-stage]) {
      inset: 0 !important;
      margin: 0 !important;
    }

    ${zoomed} { touch-action: none; }
  }
`;

export function mobileImagePreview(enabled) {
  const style = document.createElement('style');
  style.dataset.opencodex = 'enhancements';
  style.dataset.ocFeature = 'mobile-image-preview';
  style.textContent = styles;
  const viewport = matchMedia(mobile);
  let previous = null;

  // 双指缩放交给查看器，松开一指时以剩余触点为新的拖动起点。
  function track(event) {
    previous = null;
    if (!viewport.matches || event.touches.length !== 1) return;
    const touch = event.touches[0];
    if (touch.target.closest('button, input, textarea, [contenteditable="true"], [data-annotation-control]')) return;
    const stage = touch.target.closest(zoomed);
    if (stage) previous = { stage, x: touch.clientX, y: touch.clientY };
  }

  function pan(event) {
    if (!previous || event.touches.length !== 1) return;
    const { clientX, clientY } = event.touches[0];
    // 复用查看器的像素滚动逻辑，拖动边界和缩放中心由查看器统一维护。
    previous.stage.dispatchEvent(new WheelEvent('wheel', {
      bubbles: true, cancelable: true,
      deltaX: previous.x - clientX, deltaY: previous.y - clientY
    }));
    previous.x = clientX;
    previous.y = clientY;
  }

  function update(value) {
    enabled = value;
    previous = null;
    if (enabled) document.head.append(style);
    else style.remove();
    const listen = enabled ? 'addEventListener' : 'removeEventListener';
    for (const type of ['touchstart', 'touchend', 'touchcancel', 'touchmove']) {
      document[listen](type, type === 'touchmove' ? pan : track, { capture: true, passive: true });
    }
  }

  return {
    start: () => update(enabled),
    update,
    dispose: () => update(false)
  };
}
