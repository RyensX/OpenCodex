import { agentSettings } from '../shared/agent-settings.mjs';

// 使用启动器统一的设置草稿与保存队列。
export default function contextLauncher() {
  return import.meta.headless ? {} : { mountSettings: context => agentSettings(context, 'contextDetails') };
}
