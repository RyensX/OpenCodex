import { locateTooltip } from './tooltip.mjs';
import { currentThreadId } from '../shared/threads.mjs';
import { activityButton, activitySlot, buttonShell, currentRow, projectAction } from './adapter.mjs';

export function locateThread() {
  let anchor, shell, button, tooltip, pending, step;

  function locate() {
    step = null;
    pending = currentThreadId();
    reveal();
  }

  function reveal() {
    const row = currentRow(pending);
    if (row) {
      pending = null;
      row.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    } else if (pending) {
      // 展开项目后由宿主的下一次 DOM 更新继续定位。
      const action = projectAction(pending);
      if (!action) pending = null;
      else if (action.step !== step) {
        step = action.step;
        action.control.click();
      }
    }
  }

  function dispose() {
    pending = null;
    tooltip?.hide();
    tooltip = null;
    shell?.remove();
    shell = anchor = null;
    button = null;
  }

  return {
    render(label) {
      const source = activityButton();
      if (!source) return dispose();
      const slot = activitySlot(source);
      if (anchor !== source) {
        tooltip?.hide();
        shell?.remove();
        anchor = source;
        ({ shell, button } = buttonShell(anchor, slot));
        button.type = 'button';
        button.onclick = locate;
        tooltip = locateTooltip(button);
      }
      tooltip.update(label);
      button.setAttribute('aria-label', label);
      if (shell.nextSibling !== slot) slot.before(shell);
      if (pending && pending === currentThreadId()) reveal();
      else pending = null;
    },
    dispose
  };
}
