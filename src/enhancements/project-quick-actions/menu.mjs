import { t } from './i18n.mjs';

const id = 'opencodex-open-project-folder';
// 多目录项目没有原生的 Finder 菜单项，使用同规格的文件夹图标。
const folder = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M2 15V5a2 2 0 0 1 2-2h3l2 2h6a2 2 0 0 1 2 2v1M2 15l2.5-6A1.5 1.5 0 0 1 6 8h11.5a1 1 0 0 1 1 1.4l-2.5 6A2 2 0 0 1 14 17H4a2 2 0 0 1-2-2Z"/></svg>'
);

export function projectItems(items, paths, select) {
  // 通过项目操作本身识别菜单，分隔符和文件管理器项只用于定位。
  const has = key => items.some(item => item?.id === key);
  if (!has('edit-project') || (!has('remove-project') && !has('remove-local-project')) || has(id)) return items;
  const reveal = items.find(item => item?.id === 'reveal-project-folder');
  const anchors = ['reveal-project-folder', 'project-chat-actions-separator', 'project-delete-separator',
    'mark-project-threads-read', 'archive-project-threads', 'remove-local-project', 'remove-project'];
  const anchor = anchors.find(has);
  const index = items.findIndex(item => item?.id === anchor);
  const action = {
    id,
    icon: reveal?.icon ?? folder,
    message: { id, defaultMessage: t('enhancements.projectQuickActions.open') }
  };
  // 路径作为纯文本参数传入，避免花括号等文件名字符被当作消息模板解析。
  if (!paths.length) action.enabled = false;
  else if (paths.length === 1) action.onSelect = () => select(paths[0]);
  else action.submenu = paths.map((path, i) => ({
    id: id + '-' + i,
    message: { id: id + '-path', defaultMessage: '{path}' },
    messageValues: { path },
    onSelect: () => select(path)
  }));
  return [...items.slice(0, index), action, ...items.slice(index)];
}
