import { createUsage } from './usage.mjs';

// 填入 GA4 网站数据流的衡量 ID（G- 开头），留空时不加载统计页面。
const measurementId = 'G-G3QB4F48VL';

export default function usageStatistics({ id }) {
  // 无界面模式没有统计页面，忽略两端的活跃通知。
  if (import.meta.headless) return { methods: { active() {} } };
  const usage = createUsage(measurementId);
  return {
    methods: { active: usage.active },
    customPanel: true,
    mountSettings({ $, currentSettings, queueSettings }) {
      const toggle = $('feature-' + id);
      toggle.onchange = () => {
        const settings = structuredClone(currentSettings());
        settings.enhancements[id] = toggle.checked;
        queueSettings(settings, true);
      };
      return {};
    },
    update(settings) {
      usage.enable(settings.enhancements[id]);
    },
    dispose: usage.stop
  };
}
