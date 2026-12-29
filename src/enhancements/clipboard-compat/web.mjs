import { installClipboard } from './clipboard.mjs';

// 配置更新时只安装一次，关闭或卸载时恢复页面原状。
export default function clipboardCompat({ id, settings }) {
  let restore;
  function dispose() {
    restore?.();
    restore = undefined;
  }
  function update(next) {
    if (!next.enhancements[id]) return dispose();
    if (!window.isSecureContext) restore ??= installClipboard(navigator, document);
  }
  update(settings);
  return { update, dispose };
}
