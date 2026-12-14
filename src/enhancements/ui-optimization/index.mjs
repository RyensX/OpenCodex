import { createI18n } from '../../i18n.mjs';
import { messages } from './i18n.mjs';
import { locateThread } from './locate-thread.mjs';

export default function uiOptimization({ id, settings }) {
  const { t } = createI18n(messages);
  const view = locateThread();
  // 复用宿主的渲染调度，侧栏重建时重新挂载按钮。
  return {
    render() {
      if (settings.enhancements[id]) view.render(t('enhancements.uiOptimization.locate'));
      else view.dispose();
    },
    update(next) {
      settings = next;
    },
    dispose: view.dispose
  };
}
