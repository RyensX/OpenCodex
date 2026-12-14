import { priceSettings } from './settings.mjs';

// 价格更新操作挂载在自动生成的用量开关旁。
export default function usageLauncher() {
  return import.meta.headless ? {} : { mountSettings: priceSettings };
}
