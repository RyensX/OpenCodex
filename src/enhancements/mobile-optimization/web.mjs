import { mobileSettings } from './settings.mjs';
import { mobileKeyboard } from './keyboard.mjs';
import { mobileSidebar } from './sidebar.mjs';
import { mobileLinks } from './links.mjs';

// 移动端交互只读取同一个开关，iOS 视口仍由独立功能管理。
export default function mobileOptimization({ settings: initial }) {
  const enabled = initial.enhancements.mobileOptimization;
  const settings = mobileSettings(enabled);
  const features = [mobileKeyboard(enabled), mobileLinks(enabled), mobileSidebar(enabled), settings];
  return {
    render: settings.render,
    start() {
      for (const feature of features) feature.start?.();
    },
    update(value) {
      for (const feature of features) feature.update(value.enhancements.mobileOptimization);
    },
    dispose() {
      for (const feature of features) feature.dispose();
    }
  };
}
