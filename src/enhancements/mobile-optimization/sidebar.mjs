// 优先读取应用提供的侧栏状态，旧版本沿用本地化按钮名称。
const thread = '[data-app-action-sidebar-thread-row], [data-app-action-sidebar-thread-id]';
// 默认 Dot 使用固定标记，置顶 Dot 在标记后追加冒号和 ID。
const dot = '[data-sidebar-destination="builtin:orbit"], [data-sidebar-destination^="builtin:orbit:"]';
const trigger = '[aria-controls="app-shell-sidebar"], [data-app-shell-sidebar-trigger="true"], [data-slate-sidebar-toggle]';
const newChat = '[data-app-action-sidebar-project-create], [data-sidebar-destination="new-chat"]';

function isNewChatLabel(value) {
  const label = (value ?? '').trim().replace(/\s+/g, ' ');
  // 侧栏快捷入口和项目内新聊天按钮使用不同的无障碍名称。
  return /^(?:start )?new (?:chat|task)(?: (?:in|outside) .+)?$/i.test(label) ||
    /^(?:在.+?)?(?:开始|開始|创建|建立)?新(?:建)?(?:聊天|对话|對話|任务|任務)$/.test(label);
}

function startsNewChat(target) {
  if (target.closest(newChat)) return true;
  const action = target.closest('button, a, [role="button"], [role="link"]');
  if (!action) return false;
  const labelledBy = action.getAttribute('aria-labelledby')?.split(/\s+/)
    .map(id => document.getElementById(id)?.textContent).join(' ');
  // 独立检查可访问名称与可见标题，兼容不同版本的按钮实现。
  return [action.getAttribute('aria-label'), labelledBy, action.getAttribute('title'), action.textContent]
    .some(isNewChatLabel);
}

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
  const row = target.closest(`${thread}, ${dot}`);
  if (row) {
    // 行内菜单、归档等独立操作保留侧栏，标题链接仍属于会话导航。
    const control = target.closest('button, [role="button"]');
    if (!control || control === row || !row.contains(control)) return true;
    return !control.matches('[aria-haspopup], [data-sidebar-archive-thread-id]') &&
      !row.matches('button, a, [role="button"]');
  }
  return startsNewChat(target);
}

export function mobileSidebar(enabled) {
  let pending;
  function cancelCollapse() {
    if (pending !== undefined) cancelAnimationFrame(pending);
    pending = undefined;
  }
  function collapse() {
    if (!enabled) return;
    // 手机横屏或使用桌面布局时，按触屏设备的屏幕短边判断。
    const mobile = innerWidth < 768 ||
      (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 768);
    if (!mobile) return;
    cancelCollapse();
    pending = requestAnimationFrame(() => {
      pending = undefined;
      closeSidebar();
    });
  }
  // 捕获阶段识别导航，等页面处理完点击后再检查侧栏是否仍展开。
  const click = event => {
    if (enabled && navigates(event.target)) collapse();
  };
  document.addEventListener('click', click, true);
  return {
    observe(message) {
      // 官方新聊天导航消息与按钮共用收起流程，避免依赖入口的布局和文案。
      if (message?.type === 'new-chat' || message?.type === 'new-quick-chat' ||
          (message?.type === 'navigate-to-route' && message.path === '/' &&
            message.state?.focusComposerNonce != null)) collapse();
    },
    update(value) {
      enabled = value;
      if (!enabled) cancelCollapse();
    },
    dispose() {
      cancelCollapse();
      document.removeEventListener('click', click, true);
    }
  };
}
