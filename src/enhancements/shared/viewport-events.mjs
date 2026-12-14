// 每个调用方独立订阅和释放，保留 WebKit 可视视口与窗口事件的注册顺序。
export function observeViewport(refresh) {
  window.visualViewport?.addEventListener('resize', refresh);
  window.addEventListener('resize', refresh);
  window.addEventListener('orientationchange', refresh);
  return () => {
    window.visualViewport?.removeEventListener('resize', refresh);
    window.removeEventListener('resize', refresh);
    window.removeEventListener('orientationchange', refresh);
  };
}
