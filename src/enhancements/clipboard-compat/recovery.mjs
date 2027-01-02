import { createI18n, onLocaleChange } from '../../i18n.mjs';
import { messages } from './i18n.mjs';

const { t } = createI18n(messages);
const cancelled = () => new DOMException('Copy cancelled', 'AbortError');

// 只有浏览器已经拒绝自动复制时才请求一次新的用户手势；正文只在当前弹窗内存中保留。
export function createCopyRecovery(document, { translate = t, subscribeLocale = onLocaleChange } = {}) {
  let pending, disposed = false;
  return {
    request(text, retry, operation) {
      if (disposed || operation && !operation.current()) return Promise.reject(cancelled());
      pending?.cancel();
      return new Promise((resolve, reject) => {
        const previous = document.activeElement;
        const dialog = document.createElement('dialog');
        dialog.setAttribute('data-oc-clipboard-recovery', '');
        dialog.setAttribute('aria-labelledby', 'oc-clipboard-recovery-title');
        dialog.style.cssText = 'position:fixed;inset:0;margin:auto;padding:20px;width:min(480px,calc(100vw - 32px));max-width:none;max-height:80vh;max-height:80dvh;overflow:auto;border:1px solid GrayText;border-radius:12px;background:var(--main-surface-primary,Canvas);color:var(--text-primary,CanvasText);font:16px/1.5 -apple-system,BlinkMacSystemFont,system-ui;color-scheme:light dark;z-index:2147483647';
        const title = document.createElement('h2');
        title.id = 'oc-clipboard-recovery-title';
        title.style.cssText = 'margin:0 0 12px;font:inherit;font-size:18px;font-weight:600;line-height:1.4';
        const status = document.createElement('p');
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        status.style.cssText = 'margin:0 0 12px;white-space:normal';
        const field = document.createElement('textarea');
        field.readOnly = true;
        field.value = text;
        field.style.cssText = 'display:block;box-sizing:border-box;width:100%;height:28vh;max-height:38vh;min-height:80px;margin:0 0 16px;padding:10px;border:1px solid GrayText;border-radius:8px;background:transparent;color:inherit;font:16px/1.5 ui-monospace,monospace;white-space:pre-wrap;resize:vertical;-webkit-user-select:text;user-select:text';
        const footer = document.createElement('div');
        footer.style.cssText = 'display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap';
        const cancel = document.createElement('button'), copy = document.createElement('button');
        cancel.setAttribute('data-oc-clipboard-cancel', '');
        copy.setAttribute('data-oc-clipboard-copy', '');
        for (const button of [cancel, copy]) {
          button.type = 'button';
          button.style.cssText = 'min-height:44px;min-width:76px;padding:8px 16px;border:1px solid GrayText;border-radius:8px;background:ButtonFace;color:ButtonText;font:inherit;cursor:pointer';
        }
        footer.append(cancel, copy);
        dialog.append(title, status, field, footer);
        let working = false, done = false, manual = false, stopLanguage, stopOperation;
        const refresh = () => {
          title.textContent = translate('enhancements.clipboardCompat.recovery.title');
          status.textContent = translate(manual ? 'enhancements.clipboardCompat.recovery.manual' : 'enhancements.clipboardCompat.recovery.description');
          field.setAttribute('aria-label', translate('enhancements.clipboardCompat.recovery.text'));
          cancel.textContent = translate('common.cancel');
          copy.textContent = translate('enhancements.clipboardCompat.recovery.copy');
        };
        const finish = error => {
          if (done) return;
          done = true;
          if (pending === record) pending = undefined;
          stopLanguage?.();
          stopOperation?.();
          copy.removeEventListener('click', retryCopy);
          cancel.removeEventListener('click', cancelCopy);
          dialog.removeEventListener('cancel', cancelEvent);
          dialog.removeEventListener('close', cancelCopy);
          // 先清空内容再移除节点；在途异步回调随后只检查 done，不会重新显示正文。
          text = '';
          retry = undefined;
          field.value = '';
          if (dialog.open) dialog.close?.();
          dialog.remove();
          if (previous?.isConnected) previous.focus({ preventScroll: true });
          if (error) reject(error);
          else resolve();
        };
        const cancelCopy = () => { operation?.cancel(); finish(cancelled()); };
        const cancelEvent = event => { event.preventDefault(); cancelCopy(); };
        const failed = () => {
          if (done) return;
          working = false;
          copy.disabled = false;
          manual = true;
          refresh();
          field.focus({ preventScroll: true });
          field.select();
        };
        function retryCopy() {
          if (working || done) return;
          working = true;
          copy.disabled = true;
          try {
            // 在点击处理器中立即执行，不能在复制前 await 或再次走 RPC。
            const result = retry(text, () => !done);
            Promise.resolve(result).then(() => { if (!done) finish(); }, failed);
          } catch { failed(); }
        }
        const record = { cancel: cancelCopy };
        pending = record;
        copy.addEventListener('click', retryCopy);
        cancel.addEventListener('click', cancelCopy);
        dialog.addEventListener('cancel', cancelEvent);
        dialog.addEventListener('close', cancelCopy);
        stopLanguage = subscribeLocale(refresh);
        stopOperation = operation?.onCancel(cancelCopy);
        refresh();
        try {
          document.body.append(dialog);
          if (typeof dialog.showModal === 'function') dialog.showModal();
          else { dialog.setAttribute('open', ''); dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true'); }
          copy.focus({ preventScroll: true });
        } catch (error) { finish(error); }
      });
    },
    dispose() { disposed = true; pending?.cancel(); }
  };
}
