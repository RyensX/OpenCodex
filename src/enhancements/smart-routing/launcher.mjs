import { routingSettings } from './settings.mjs';

// 仅在启动器创建设置页面时装配调度面板。
export default function routingLauncher() {
  return import.meta.headless ? {} : { customPanel: true, mountSettings: routingSettings };
}
