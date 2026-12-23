import { trackInteraction } from './observers/interaction.mjs';

// 网页挂载时已有初始配置，后续开关变更由公共运行时下发。
export default function usageWeb({ id, settings, transmit }) {
  const tracker = trackInteraction(id, () => transmit({ op: 'usage-active' }));
  tracker.update(settings);
  return tracker;
}
