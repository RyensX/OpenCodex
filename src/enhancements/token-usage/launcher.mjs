import { agentSettings } from '../shared/agent-settings.mjs';
import { priceSettings } from './settings.mjs';

// 价格更新操作挂载在自动生成的用量开关旁。
export default function usageLauncher() {
  return import.meta.headless ? {} : { mountSettings };
}

function mountSettings(context) {
  const prices = priceSettings(context);
  const agents = agentSettings(context, 'tokenUsage');
  return {
    input: agents.input,
    render(snapshot, editing) {
      prices.render(snapshot);
      agents.render(snapshot, editing);
    }
  };
}
