import { createI18n } from '../../i18n.mjs';

export const messages = {
  'enhancements.mobileOptimization.backToSettings': ["返回设置", "Back to settings"],
  'enhancements.mobileOptimization.title': ["移动端优化", "Mobile optimization"],
  'enhancements.mobileOptimization.description': ["窄屏单栏显示设置，减少软键盘遮挡，选择会话后自动收起侧栏，长按链接打开右键菜单", "Show settings in one column on narrow screens, keep the input visible, close the sidebar after selecting a chat, and long-press links to open context menus."],
};

export const { t } = createI18n(messages);
