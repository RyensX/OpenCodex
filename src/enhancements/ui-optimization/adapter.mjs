// 活动视图在导航和筛选模式下使用不同的无障碍名称。
const labels = ['活动视图', '查看活动', '关闭活动视图', 'Activity view', 'View activity', 'Turn off activity view'];
const activity = labels.map(label => `button[aria-label="${label}"]`).join(',');

export function activityButton() {
  return document.querySelector(activity);
}

// 单独占用工具栏的一格，让原生布局负责按钮间距。
export function activitySlot(anchor) {
  const wrapper = anchor.parentElement.closest('div.flex');
  return wrapper?.querySelectorAll('button').length === 1 ? wrapper : anchor;
}

// 活动视图只负责定位，优先沿用同一工具栏中搜索按钮的配色和悬停样式。
export function buttonShell(activityAnchor, activityContainer) {
  const search = activityContainer.parentElement.querySelector(
    'button[data-sidebar-destination="search"], button[aria-label^="搜索"], button[aria-label^="Search" i]'
  );
  const anchor = search ?? activityAnchor;
  const slot = search ? activitySlot(search) : activityContainer;
  const icon = anchor.querySelector('svg');
  let shell = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const glyph = shell;
  let button;
  for (let node = icon ?? anchor; node; node = node.parentElement) {
    if (node !== icon) {
      const parent = document.createElement(node.localName);
      parent.append(shell);
      shell = parent;
    }
    for (const { name, value } of node.attributes) {
      if (['class', 'style', 'width', 'height'].includes(name) ||
          /^data-(size|color|variant|uniform|pill|no-autosize|icon-size)$/.test(name)) {
        shell.setAttribute(name, value);
      }
    }
    if (node === anchor) button = shell;
    if (node === slot) break;
  }
  glyph.setAttribute('aria-hidden', 'true');
  glyph.setAttribute('viewBox', '0 0 20 20');
  glyph.setAttribute('width', icon?.getAttribute('width') ?? '16');
  glyph.setAttribute('height', icon?.getAttribute('height') ?? '16');
  glyph.innerHTML = '<g fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"><circle cx="10" cy="10" r="5.8"/><circle cx="10" cy="10" r="1.8"/><path d="M10 2v3m0 10v3M2 10h3m10 0h3"/></g>';
  return { shell, button };
}

export function currentRow(id) {
  const active = document.querySelector('[data-app-action-sidebar-thread-active="true"]');
  if (active || !id) return active;
  return document.querySelector(`[data-app-action-sidebar-thread-id="local:${id}"], [data-app-action-sidebar-thread-id$=":${id}"], [data-app-action-sidebar-thread-id="${id}"]`);
}

// 折叠时会话行尚未挂载，从项目组件的分组数据读取归属。
function ownsThread(row, id) {
  const keys = Object.keys(row);
  let fiber = row[keys.find(key => key.startsWith('__reactFiber$'))];
  const current = row[keys.find(key => key.startsWith('__reactProps$'))];
  if (fiber?.memoizedProps !== current) fiber = fiber?.alternate;
  for (; fiber; fiber = fiber.return) {
    const props = fiber.memoizedProps;
    const group = props?.group ?? props?.row?.group;
    if (group?.threadKeys?.some(key => key === id || key.endsWith(':' + id))) return true;
  }
  return false;
}

export function projectAction(id) {
  for (const row of document.querySelectorAll('[data-app-action-sidebar-project-row]')) {
    if (!ownsThread(row, id)) continue;
    const { appActionSidebarProjectCollapsed, appActionSidebarProjectId } = row.dataset;
    if (appActionSidebarProjectCollapsed === 'true') return { control: row, step: 'expand' };
    const list = document.querySelector(`[data-app-action-sidebar-project-list-id="${CSS.escape(appActionSidebarProjectId)}"]`);
    // 只使用目标项目自己的分页按钮。
    const more = Array.from(list?.querySelectorAll('button, [role="button"]') ?? []).find(control =>
      !control.closest('[data-app-action-sidebar-thread-row]') &&
      /^(显示更多|查看更多|显示全部|Show more|Show all)$/i.test(control.textContent.trim())
    );
    if (more) return { control: more, step: 'more' };
  }
}

// 官方在首次采纳后省略提示。沿用其内联标签和样式，让编辑器负责换行和间距。
export function predictionContents() {
  return document.querySelectorAll('[contenteditable="true"] [data-cumberbatch] > .cumberbatch-content');
}

export function mountPredictionHint(content, label) {
  const native = content.nextElementSibling;
  if (native) return { hint: native };

  const hint = document.createElement('span');
  hint.className = 'pointer-events-none inline-block rounded-[7px] bg-text/3 px-1.75 py-0.5 text-sm leading-4 font-normal whitespace-nowrap text-text-tertiary/50 select-none';
  hint.contentEditable = 'false';
  hint.textContent = label;
  content.classList.add('me-1.5');
  content.after(hint);
  return {
    hint,
    remove() {
      hint.remove();
      content.classList.remove('me-1.5');
    }
  };
}
