import { triggerSettings } from './settings.mjs';

// 无界面实例只消费保存后的策略。
export default function interactiveLauncher() {
  return import.meta.headless ? {} : { mountSettings: triggerSettings };
}
