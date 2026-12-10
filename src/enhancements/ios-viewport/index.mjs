// 视口高度和安全区样式独立管理，卸载恢复页面原有高度变量。
export function iosViewport(initial) {
  let enabled=initial.enhancements.iosViewport;
  const previousHeight=document.documentElement.style.getPropertyValue('--oc-height');
  const style=document.createElement('style');
  style.dataset.opencodex='enhancements';style.dataset.ocFeature='ios-viewport';
  const refresh=()=>{
    style.textContent=enabled?'@media(max-width:760px){html,body,#root{min-height:var(--oc-height,100dvh)!important}body{padding-bottom:env(safe-area-inset-bottom)}}':'';
    document.documentElement.style.setProperty('--oc-height',(window.visualViewport?.height||innerHeight)+'px');
  };
  window.visualViewport?.addEventListener('resize',refresh);
  // WebKit 部分视口变化通过窗口事件通知，与 visualViewport 共用更新逻辑。
  window.addEventListener('resize',refresh);window.addEventListener('orientationchange',refresh);
  return {
    start(){document.head.append(style);refresh();},
    update(value){enabled=value.enhancements.iosViewport;refresh();},
    dispose(){style.remove();document.documentElement.style.setProperty('--oc-height',previousHeight);window.visualViewport?.removeEventListener('resize',refresh);window.removeEventListener('resize',refresh);window.removeEventListener('orientationchange',refresh);}
  };
}
