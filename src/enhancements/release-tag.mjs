import { t } from './i18n.mjs';

const latest = 'https://github.com/RyensX/OpenCodex/releases/latest';

// 右侧插槽外层负责测量宽度，标签放进实际排列按钮的容器。
function rightActions() {
  // 设置页等界面也共用顶部工具栏，仅在会话控件出现时挂载。
  if (!document.querySelector('button.conversation-header-control')) return;
  const groups = document.querySelectorAll(
    '[data-app-shell-header-slot="end"] .inline-flex.gap-toolbar-action, ' +
    '[data-app-shell-header-toolbar] .ms-auto.flex.justify-end'
  );
  for (const group of groups) {
    if (group.closest('[inert], [aria-hidden="true"]')) continue;
    if (group.querySelector('button:not([data-oc-release-tag]), [role="button"]')) return group;
  }
}

export function releaseTag(initial, openRelease) {
  let version = initial.pendingRelease;
  let opened;
  let tag;

  function createTag() {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.ocReleaseTag = '';
    button.style.cssText = `
      -webkit-app-region: no-drag; pointer-events: auto; cursor: pointer;
      flex: none; align-self: center; margin-inline-end: 4px; padding: 0 4px;
      border: 0; border-radius: 4px; background: #c62828; color: white;
      white-space: nowrap; font-size: 10px; font-weight: 600; line-height: 15px;
    `;
    button.onclick = (event) => {
      event.stopPropagation();
      // 先在当前窗口隐藏，等待宿主同步其他窗口时避免重绘闪烁。
      opened = version;
      button.remove();
      openRelease(latest, opened);
    };
    return button;
  }

  return {
    update(settings) {
      version = settings.pendingRelease;
    },
    render() {
      const group = version && version !== opened && rightActions();
      if (!group) {
        tag?.remove();
        return;
      }
      tag ??= createTag();
      const label = t('enhancements.release.available');
      if (tag.textContent !== label) tag.textContent = label;
      tag.title = `OpenCodex v${version}`;
      if (group.firstElementChild !== tag) group.prepend(tag);
    },
    dispose() {
      tag?.remove();
    }
  };
}
