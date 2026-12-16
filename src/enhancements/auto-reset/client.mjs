import { resetCredits } from './credits.mjs';
import { resetPlan } from './plan.mjs';
import { resetController } from './controller.mjs';

// 入口只装配客户端能力，将开关和卸载映射到控制器的启停。
export default function autoReset({ id, objects, remember, scheduler, report, launcher }) {
  const controller = resetController({
    credits: resetCredits(objects, remember), plan: resetPlan(), scheduler, report, launcher
  });
  return {
    update(settings) {
      if (settings.enhancements[id]) controller.start();
      else controller.stop();
    },
    dispose: controller.stop
  };
}
