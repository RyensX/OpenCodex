import { t } from './i18n.mjs';

const listSelector = '[data-settings-nav-scroll-container]';
const itemSelector = '[data-settings-panel-slug], [data-list-navigation-item="true"][aria-current]';

const styles = `
  /* 原生双栏底板独立于详情栏，圆角边框由底板的伪元素绘制。 */
  [data-app-shell-frame]:has([data-oc-settings-list]) [data-app-shell-surface-backing] {
    display: none !important;
  }
  [data-oc-settings-list] {
    width: 100% !important;
    max-width: none !important;
    flex: 0 0 100% !important;
  }
  [data-oc-settings-list] :is(div, nav):has([data-settings-nav-scroll-container]) {
    width: 100% !important;
    max-width: none !important;
  }
  /* 详情页保留原生导航头，下面的可用高度全部交给内容区。 */
  :has(> [data-oc-settings-list="detail"] [data-oc-settings-back]) {
    flex-direction: column !important;
  }
  [data-oc-settings-list="detail"]:has([data-oc-settings-back]) {
    flex: none !important;
    height: auto !important;
  }
  [data-oc-settings-list="detail"] :is(div, nav):has([data-oc-settings-back]) {
    height: auto !important;
    flex-basis: auto !important;
  }
  [data-oc-settings-list="detail"] .absolute:has([data-oc-settings-back]) {
    position: relative !important;
  }
  [data-oc-settings-list="list"] [data-oc-settings-back],
  [data-oc-settings-list="detail"] :is([data-oc-settings-app-back], [data-sidebar-header-search], [data-settings-nav-scroll-container]),
  [data-oc-settings-list="detail"]:not(:has([data-oc-settings-back])),
  [data-oc-settings-content="list"] {
    display: none !important;
  }
  [data-oc-settings-content="detail"] {
    min-height: 0;
    min-width: 0;
    flex: 1 1 0% !important;
  }
  [data-oc-settings-back-row] {
    flex: none;
    display: flex;
    flex-direction: column;
    padding-inline: var(--padding-row-x, 8px);
  }
  /* 长值换到标题下方，短开关仍与标题同行。 */
  [data-oc-settings-content] [data-settings-search-entry].flex.justify-between:not(:has([role="switch"], input[type="checkbox"])) {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
    overflow-wrap: anywhere;
  }
  [data-oc-settings-content] [data-settings-search-entry].flex.justify-between > :last-child {
    min-width: 0;
    max-width: 100%;
  }
`;

// 独立设置页和弹窗的外壳不同，从原生导航和内容标记找到两栏的公共容器。
function columns(list, panel) {
  let sidebar = list.closest('nav');
  if (!sidebar || sidebar.contains(panel)) return;
  while (!sidebar.parentElement.contains(panel)) sidebar = sidebar.parentElement;
  const content = [...sidebar.parentElement.children].find(child => child.contains(panel));
  return { sidebar, content };
}

// 只复用原生导航项的外观，返回动作仍由手机端的浏览器历史控制。
function backControl(list) {
  const button = document.createElement('button');
  button.type = 'button';
  button.onclick = () => history.back();
  const source = list.closest('nav').querySelector('[role="link"]:has(svg):not([data-settings-nav-scroll-container] *)');
  const label = t('enhancements.mobileOptimization.backToSettings');
  if (source) {
    // 两个按钮占用同一个导航位置，切换时只改变可见性。
    source.dataset.ocSettingsAppBack = '';
    button.dataset.ocSettingsBack = '';
    button.className = source.className;
    const copy = source.cloneNode(true);
    const text = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
    while (text.nextNode()) {
      if (text.currentNode.nodeValue.trim() && !text.currentNode.parentElement.closest('svg')) {
        text.currentNode.nodeValue = label;
        break;
      }
    }
    button.append(...copy.childNodes);
    source.after(button);
    return { row: button, source };
  } else {
    // 弹窗布局的导航头只有标题，使用同尺寸的返回图标。
    button.className = 'flex items-center gap-2 px-2 py-2 mb-2 text-sm rounded-lg hover:bg-secondary-ghost-hover';
    button.innerHTML = '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M16 10H4m5-5-5 5 5 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    button.append(label);
  }
  const row = document.createElement('div');
  row.dataset.ocSettingsBackRow = '';
  row.append(button);
  return { row, source };
}

export function mobileSettings(enabled) {
  const narrow = matchMedia('(width < 768px)');
  const style = document.createElement('style');
  style.dataset.ocFeature = 'mobile-settings';
  style.textContent = styles;
  let view, detail = false, scrollTop = 0;

  function show(open) {
    detail = open;
    const mode = open ? 'detail' : 'list';
    view.sidebar.dataset.ocSettingsList = mode;
    view.content.dataset.ocSettingsContent = mode;
    if (!open) view.list.scrollTop = scrollTop;
  }

  function select(event) {
    const item = event.target.closest(itemSelector);
    if (!item || item.matches(':disabled, [aria-disabled="true"]') || item.querySelector('a[href]')) return;
    scrollTop = view.list.scrollTop;
    // 原生页面负责切换设置项，浏览器只记录列表与详情之间的一步。
    history.pushState({ ...history.state, ocSettingsDetail: true }, '');
    show(true);
  }

  function navigate(event) {
    // 横屏期间也同步历史位置，转回窄屏时保持当前层级。
    if (!enabled || !document.querySelector(listSelector)) return;
    detail = Boolean(event.state?.ocSettingsDetail);
    if (view) show(detail);
  }

  function detach() {
    view.list.removeEventListener('click', select, true);
    delete view.sidebar.dataset.ocSettingsList;
    delete view.content.dataset.ocSettingsContent;
    if (view.back.source) delete view.back.source.dataset.ocSettingsAppBack;
    view.back.row.remove();
    style.remove();
    view = null;
  }

  function render() {
    if (!enabled || (!narrow.matches && !detail && !scrollTop)) {
      if (view) detach();
      return;
    }
    const list = document.querySelector(listSelector);
    const panel = list && narrow.matches && document.querySelector('[data-settings-panel]');
    if (view && view.list === list && view.panel === panel) return;
    if (view) detach();
    if (!panel) {
      if (!list) {
        detail = false;
        scrollTop = 0;
      }
      return;
    }
    const layout = columns(list, panel);
    if (!layout) return;
    view = { list, panel, back: backControl(list), ...layout };
    document.head.append(style);
    if (!view.back.source) panel.prepend(view.back.row);
    list.addEventListener('click', select, true);
    show(detail);
  }

  return {
    start() {
      narrow.addEventListener('change', render);
      window.addEventListener('popstate', navigate);
    },
    render,
    update(value) {
      enabled = value;
      if (!enabled) {
        detail = false;
        scrollTop = 0;
      }
      render();
    },
    dispose() {
      narrow.removeEventListener('change', render);
      window.removeEventListener('popstate', navigate);
      if (view) detach();
    }
  };
}
