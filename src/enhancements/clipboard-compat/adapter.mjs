import { installClipboard } from './clipboard.mjs';
import { installRichClipboard } from './rich.mjs';
import { createCopyRecovery } from './recovery.mjs';
import { createCopyOperations } from './operations.mjs';

// 网页模块在发起原生 RPC 前选择本机服务，保留 Safari 仅限点击任务的复制权限。
export function installClipboardService(scope, navigator, document) {
  let enabled = true;
  const active = () => enabled;
  const operations = createCopyOperations(active);
  const recovery = createCopyRecovery(document);
  const restoreClipboard = installClipboard(navigator, document, { active, operations, recover: recovery.request });
  const key = '__ocClipboard';
  const original = Object.getOwnPropertyDescriptor(scope, key);
  const value = navigator.clipboard;
  let restoreRich;
  try {
    restoreRich = installRichClipboard(value, restoreClipboard.writeForOperation, active, operations);
    Object.defineProperty(scope, key, { configurable: true, value });
  } catch (error) {
    enabled = false;
    recovery.dispose();
    restoreRich?.();
    restoreClipboard();
    throw error;
  }
  return () => {
    enabled = false;
    recovery.dispose();
    if (scope[key] === value) {
      if (original) Object.defineProperty(scope, key, original);
      else delete scope[key];
    }
    restoreRich?.();
    restoreClipboard();
  };
}
