import { contextController } from './controller.mjs';
import { contextDetailsView } from './view.mjs';

// 将宿主查询能力和当前页面的浮层注入控制器。
export default function contextDetails({ settings, readTokenUsage, schedule }) {
  return contextController({ initial: settings, readTokenUsage, schedule, view: contextDetailsView(schedule) });
}
