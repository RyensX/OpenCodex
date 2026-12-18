import { createI18n } from '../../i18n.mjs';

// 两端共用菜单名称，设置说明区分点击行为。
export const messages = {
  'enhancements.projectQuickActions.title': ['项目快捷操作', 'Project quick actions'],
  'enhancements.projectQuickActions.description': ['在项目菜单中打开项目文件夹，网页端复制所选路径。', 'Open a project folder from the project menu or copy its path on the web.'],
  'enhancements.projectQuickActions.open': ['打开项目文件夹', 'Open project folder']
};

export const { t } = createI18n(messages);
