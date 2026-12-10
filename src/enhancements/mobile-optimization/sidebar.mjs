// 优先读取应用提供的侧栏状态，旧版本沿用本地化按钮名称。
const thread = '[data-app-action-sidebar-thread-row], [data-app-action-sidebar-thread-id]';
const trigger = '[aria-controls="app-shell-sidebar"], [data-app-shell-sidebar-trigger="true"], [data-slate-sidebar-toggle]';

function closeSidebar() {
  const open = document.querySelector('[data-app-shell-sidebar-open]')?.getAttribute('data-app-shell-sidebar-open');
  if (open === 'false') return;
  const visible = button => button.getBoundingClientRect().width > 0;
  const toggle = [...document.querySelectorAll(trigger)].find(button =>
    visible(button) && (button.getAttribute('aria-expanded') ?? open) === 'true'
  );
  const legacy = 'button[aria-label="隐藏侧边栏"], button[aria-label="Hide sidebar"], button[aria-label="收起侧边栏"]';
  (toggle ?? [...document.querySelectorAll(legacy)].find(visible))?.click();
}

function navigates(target) {
  const row = target.closest(thread);
  if (row) {
    // 行内菜单、归档等独立操作保留侧栏，标题链接仍属于会话导航。
    const control = target.closest('button, [role="button"]');
    if (!control || control === row || !row.contains(control)) return true;
    return !control.matches('[aria-haspopup], [data-sidebar-archive-thread-id]') &&
      !row.matches('button, a, [role="button"]');
  }
  if (target.closest('[data-app-action-sidebar-project-create], [data-sidebar-destination="new-chat"]')) return true;
  const action = target.closest('button, a, [role="button"]');
  return action && ['新聊天', 'New chat'].includes(action.getAttribute('aria-label') || action.textContent.trim());
}

export function mobileSidebar(enabled) {
  let pending;
  function cancelCollapse() {
    if (pending !== undefined) cancelAnimationFrame(pending);
    pending = undefined;
  }
  // 捕获阶段识别导航，等页面处理完点击后再检查侧栏是否仍展开。
  const collapse = event => {
    if (!enabled) return;
    // 手机横屏或使用桌面布局时，按触屏设备的屏幕短边判断。
    const mobile = innerWidth < 768 ||
      (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 768);
    if (!mobile || !navigates(event.target)) return;
    cancelCollapse();
    pending = requestAnimationFrame(() => {
      pending = undefined;
      closeSidebar();
    });
  };
  document.addEventListener('click', collapse, true);
  return {
    update(value) {
      enabled = value;
      if (!enabled) cancelCollapse();
    },
    dispose() {
      cancelCollapse();
      document.removeEventListener('click', collapse, true);
    }
  };
}
