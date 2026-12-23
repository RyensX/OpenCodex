import { createUsage } from './usage.mjs';

// 各实例共享一个统计沙箱，无界面模式没有启动器页面。
export default function usageStatistics({ id }) {
  if (import.meta.headless) return { methods: { active() {}, message() {}, releasePrompt() {} } };
  const usage = createUsage(id);
  return {
    methods: {
      // 网页沿用已有的无参数活跃通知。
      active: (clientType = 'web') => usage.active(clientType),
      message: usage.message,
      releasePrompt: usage.releasePrompt
    },
    customPanel: true,
    mountSettings({ $, currentSettings, queueSettings }) {
      const toggle = $('feature-' + id);
      toggle.onchange = () => {
        const settings = structuredClone(currentSettings());
        settings.enhancements[id] = toggle.checked;
        queueSettings(settings, true);
      };
      // 观察保存后的完整快照，忽略正在编辑的设置草稿。
      return { render: usage.snapshot };
    },
    update(settings) {
      usage.enable(settings.enhancements[id]);
    },
    dispose: usage.stop
  };
}
