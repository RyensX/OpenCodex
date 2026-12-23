import { mobileImagePreview } from './image-preview.mjs';
import { mobileSettings } from './settings.mjs';
import { mobileKeyboard } from './keyboard.mjs';
import { mobileSidebar } from './sidebar.mjs';
import { mobileLinks } from './links.mjs';
import { terminalCopy } from './terminal-copy.mjs';

// 移动端交互只读取同一个开关，iOS 视口仍由独立功能管理。
export default function mobileOptimization({ settings: initial }) {
  const enabled = initial.enhancements.mobileOptimization;
  const settings = mobileSettings(enabled);
  const sidebar = mobileSidebar(enabled);
  const features = [
    mobileKeyboard(enabled), mobileLinks(enabled), mobileImagePreview(enabled), terminalCopy(enabled), sidebar, settings
  ];
  return {
    render: settings.render,
    start() {
      for (const feature of features) feature.start?.();
    },
    update(value) {
      for (const feature of features) feature.update(value.enhancements.mobileOptimization);
    },
    observe: sidebar.observe,
    outgoing: sidebar.observe,
    dispose() {
      for (const feature of features) feature.dispose();
    }
  };
}
