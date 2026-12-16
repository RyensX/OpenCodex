import { $ } from './dom.js';
import { state, busy, pending, beginAction, endAction } from './state.js';

export const invoke = (command, args) => window.__TAURI__.core.invoke(command, args);

// 用户操作保留后端确认往返与失败后的状态刷新。
export function createActions({ render, notice }) {
  function confirmAction(details) {
    const dialog = $('action-confirm-dialog');
    $('action-confirm-title').textContent = details.title;
    $('action-confirm-message').textContent = details.message;
    const accept = $('action-confirm-accept');
    accept.textContent = details.label;
    accept.className = `button ${details.tone}`;
    return new Promise((resolve) => {
      let accepted = false;
      accept.onclick = () => {
        accepted = true;
        dialog.close();
      };
      $('action-confirm-cancel').onclick = $('action-confirm-close').onclick = () => dialog.close();
      dialog.addEventListener('close', () => resolve(accepted), { once: true });
      dialog.showModal();
      $('action-confirm-cancel').focus();
    });
  }
  // 多个实例可以同时发起操作，共用的确认框逐个展示。
  let confirmations = Promise.resolve();
  async function act(action, payload = {}) {
    if (busy || pending.has(payload.id) || (!payload.id && pending.size)) return false;
    beginAction(action, payload.id);
    notice('');
    $('dialog-error').hidden = true;
    if (state) render(state);
    try {
      let result = await invoke('action', { action, payload });
      // 后端提供当前操作说明，确认后重新校验状态并执行。
      while (result.confirmation) {
        const details = result.confirmation;
        confirmations = confirmations.then(() => confirmAction(details));
        if (!(await confirmations)) return false;
        result = await invoke('action', {
          action,
          payload: { ...payload, confirmation: result.confirmation }
        });
      }
      render(result);
      return true;
    } catch (error) {
      // 停止失败时网关可能已经断开，用实际状态替换操作前的快照。
      try {
        render(await invoke('status'));
      } catch {}
      notice(String(error), true);
      return false;
    } finally {
      endAction(payload.id);
      if (state) render(state);
    }
  }
  return act;
}
