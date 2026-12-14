import { createI18n } from '../../i18n.mjs';
import { messages } from './i18n.mjs';
import { locateThread } from './locate-thread.mjs';
import { predictionHints } from './prediction-hint.mjs';

export default function uiOptimization({ id, settings }) {
  const { t } = createI18n(messages);
  const view = locateThread();
  const hints = predictionHints();
  function dispose() {
    view.dispose();
    hints.dispose();
  }
  // 复用宿主的渲染调度，侧栏重建时重新挂载按钮。
  return {
    render() {
      if (!settings.enhancements[id]) return dispose();
      view.render(t('enhancements.uiOptimization.locate'));
      hints.render(t('enhancements.uiOptimization.acceptPrediction'));
    },
    update(next) {
      settings = next;
    },
    dispose
  };
}
