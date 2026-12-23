// 只观察桌面会话工具栏中实际可见的更新按钮，后台挂载不算展示。
export function observeReleasePrompt(notify) {
  let target, button, observer;
  const shown = new Set();

  function show() {
    if (shown.has(target)) return;
    shown.add(target);
    notify({ version: target, clicked: false });
  }

  function click(event) {
    if (!event.isTrusted || document.hidden) return;
    // 捕获阶段先于按钮自身的移除逻辑，也能覆盖首帧立即点击。
    show();
    notify({ version: target, clicked: true });
  }

  function detach() {
    observer?.disconnect();
    button?.removeEventListener('click', click, true);
    document.removeEventListener('visibilitychange', observeVisibility);
    button = observer = undefined;
  }

  function observeVisibility() {
    observer?.disconnect();
    if (document.hidden || shown.has(target)) return;
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.target !== button || !button.isConnected || document.hidden) continue;
        if (entry.isIntersecting && entry.intersectionRatio > 0 && getComputedStyle(button).visibility === 'visible') {
          show();
          observer.disconnect();
        }
      }
    });
    observer.observe(button);
  }

  return {
    update(version) {
      if (target === version) return;
      detach();
      target = version;
    },
    render() {
      if (!target) return;
      const next = document.querySelector('[data-oc-release-tag]');
      if (button === next) return;
      detach();
      button = next;
      if (!button) return;
      button.addEventListener('click', click, true);
      document.addEventListener('visibilitychange', observeVisibility);
      observeVisibility();
    },
    dispose: detach
  };
}
