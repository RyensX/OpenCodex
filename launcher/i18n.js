import { createI18n } from '../src/i18n.mjs';
import { messages } from './messages.js';

// 启动器的模板和动态控件共用一套词条。
export { locale, setLocale } from '../src/i18n.mjs';
export const { t, localize } = createI18n(messages);
