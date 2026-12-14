// 视口尺寸和安全区样式归当前挂载所有，结束时恢复原有高度。
export function viewportStyle() {
  const root = document.documentElement.style;
  const previousHeight = root.getPropertyValue('--oc-height');
  const style = document.createElement('style');
  style.dataset.opencodex = 'enhancements';
  style.dataset.ocFeature = 'ios-viewport';
  return {
    mount() {
      document.head.append(style);
    },
    refresh(enabled) {
      style.textContent = enabled
        ? '@media(max-width:760px){html,body,#root{min-height:var(--oc-height,100dvh)!important}body{padding-bottom:env(safe-area-inset-bottom)}}'
        : '';
      root.setProperty('--oc-height', (window.visualViewport?.height || innerHeight) + 'px');
    },
    dispose() {
      style.remove();
      root.setProperty('--oc-height', previousHeight);
    }
  };
}
