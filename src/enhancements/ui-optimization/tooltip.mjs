// 提示独立挂到页面上，避免被侧栏的滚动容器裁剪。
export function locateTooltip(button) {
  const tip = document.createElement('div');
  tip.setAttribute('role', 'tooltip');
  tip.style.cssText = `
    position:fixed; z-index:1000; pointer-events:none; white-space:nowrap;
    padding:8px 14px; border-radius:999px; background:#191c1e; color:white;
    font-size:12px; font-weight:500; line-height:17px;
    box-shadow:0 6px 20px #0003, inset 0 0 0 1px #ffffff0d;
    translate:-50% 0; transform-origin:top center;
  `;

  function hide() {
    tip.remove();
    window.removeEventListener('resize', hide);
    document.removeEventListener('scroll', hide, true);
  }

  function show() {
    if (tip.isConnected) return;
    const rect = button.getBoundingClientRect();
    tip.style.left = rect.left + rect.width / 2 + 'px';
    tip.style.top = rect.bottom + 4 + 'px';
    document.body.append(tip);
    tip.animate([
      { opacity: 0, transform: 'translateY(-2px) scale(.96)' },
      { opacity: 1, transform: 'none' }
    ], { duration: 120, easing: 'ease-out' });
    window.addEventListener('resize', hide);
    document.addEventListener('scroll', hide, true);
  }

  button.onmouseenter = show;
  button.onmouseleave = button.onblur = button.onpointerdown = hide;
  button.onfocus = () => { if (button.matches(':focus-visible')) show(); };
  button.onkeydown = event => { if (event.key === 'Escape') hide(); };
  return {
    update(label) {
      // 语言切换时同步更新已显示的提示。
      if (tip.textContent !== label) tip.textContent = label;
    },
    hide
  };
}
