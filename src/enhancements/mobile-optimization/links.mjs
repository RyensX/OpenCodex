const links = 'a[href], [role="link"], [data-file-reference]';
const longPressEvents = new WeakSet();

// 网页菜单只接管本次手势生成的事件，鼠标右键仍走原有流程。
export function isLinkLongPress(event) {
  return longPressEvents.has(event);
}

export function mobileLinks(enabled) {
  const style = document.createElement('style');
  style.dataset.ocFeature = 'mobile-links';
  const refresh = () => {
    style.textContent = enabled ? `@media (any-pointer: coarse) {
      :is(${links}), :is(${links}) * {
        -webkit-touch-callout: none;
        -webkit-user-select: none;
        user-select: none;
      }
    }` : '';
  };
  let press, opened;
  function cancel() {
    if (press) clearTimeout(press.timer);
    press = undefined;
  }
  function reset() {
    cancel();
    opened = undefined;
  }
  function down(event) {
    reset();
    if (!enabled || event.pointerType !== 'touch' || !event.isPrimary) return;
    const link = event.target.closest(links);
    if (!link || link.matches('[aria-disabled="true"], [data-disabled]')) return;
    const { pointerId, clientX, clientY, target } = event;
    // 让原链接组件生成菜单项，保留它的坐标、回调和文件下载扩展。
    const open = () => {
      cancel();
      if (!link.isConnected) return;
      opened = link;
      const menu = new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, composed: true, button: 2, clientX, clientY
      });
      longPressEvents.add(menu);
      (link.contains(target) ? target : link).dispatchEvent(menu);
    };
    press = { pointerId, clientX, clientY, link, open, timer: setTimeout(open, 500) };
  }
  function move(event) {
    if (press?.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) > 10) cancel();
  }
  function end(event) {
    if (press?.pointerId === event.pointerId) cancel();
  }
  // 部分浏览器会额外派发原生菜单和抬手点击，只拦截同一链接上的重复事件。
  function intercept(event) {
    if (isLinkLongPress(event) || (event.type === 'click' && event.detail === 0)) return;
    const link = event.type === 'click' ? opened : opened ?? press?.link;
    if (!link?.contains(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    // 浏览器先识别长按时立即接续菜单，避免随后的 pointercancel 取消定时器。
    if (event.type === 'contextmenu') press?.open();
    else opened = undefined;
  }
  const listeners = {
    pointerdown: down, pointermove: move, pointerup: end, pointercancel: end,
    scroll: cancel, contextmenu: intercept, click: intercept
  };
  return {
    start() {
      document.head.append(style);
      // 菜单获得焦点也会使链接失焦，只在窗口失焦时清除手势。
      window.addEventListener('blur', reset);
      refresh();
      for (const [type, handler] of Object.entries(listeners))
        window.addEventListener(type, handler, true);
    },
    update(value) {
      if (enabled === value) return;
      enabled = value;
      reset();
      refresh();
    },
    dispose() {
      reset();
      style.remove();
      window.removeEventListener('blur', reset);
      for (const [type, handler] of Object.entries(listeners))
        window.removeEventListener(type, handler, true);
    }
  };
}
