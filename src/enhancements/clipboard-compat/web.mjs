import { installClipboardService } from './adapter.mjs';

// 配置更新时只安装一次，关闭或卸载时恢复页面原状。
export default function clipboardCompat({ id, settings }) {
  let restore, enabled = false;
  function dispose() {
    restore?.();
    restore = undefined;
  }
  function update(next) {
    enabled = next.enhancements[id];
    if (!enabled) return dispose();
    restore ??= installClipboardService(globalThis, navigator, document);
  }
  update(settings);
  return {
    update,
    // 官方普通文本复制通过应用服务调用，必须在本机接管，不能发给远程桌面。
    localHostCall(path, args) {
      if (enabled && path.length === 2 && path[0] === 'clipboard' && path[1] === 'writeText')
        return { result: navigator.clipboard.writeText(args[0]) };
    },
    dispose() { enabled = false; dispose(); }
  };
}
