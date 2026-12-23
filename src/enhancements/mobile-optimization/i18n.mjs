import { createI18n } from '../../i18n.mjs';

export const messages = {
  'enhancements.mobileOptimization.backToSettings': ["返回设置", "Back to settings"],
  'enhancements.mobileOptimization.title': ["移动端优化", "Mobile optimization"],
  'enhancements.mobileOptimization.description': ["窄屏设置单栏布局、软键盘遮挡优化、选择会话自动收起侧栏、长按链接打开右键菜单、终端长按选词复制、图片交互优化", "Single-column settings on narrow screens, less overlap from the on-screen keyboard, automatic sidebar collapse after selecting a chat, long-press menus for links, long-press selection and copying in the terminal, and improved image viewing and gestures."],
};

export const { t } = createI18n(messages);
