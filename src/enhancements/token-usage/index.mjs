import { usageController } from './controller.mjs';
import { usageView } from './view.mjs';

// 每次挂载独立创建用量视图和控制器。
export default function tokenUsage({ settings, readTokenUsage, schedule }) {
  return usageController({ initial: settings, readTokenUsage, schedule, view: usageView(schedule) });
}
