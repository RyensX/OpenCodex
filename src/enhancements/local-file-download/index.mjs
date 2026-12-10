import { isLinkLongPress } from '../mobile-optimization/links.mjs';
import { fileReference } from './paths.mjs';
import { fileMenu } from './menu.mjs';

const DOWNLOAD = 'opencodex-download-local-file';
// 只在网页端装配；以本次右键事件绑定文件，菜单准备期间点击其他位置会取消关联。
export function localFileDownload(initial, { downloadFile }, menu = fileMenu()) {
  let enabled = initial.enhancements.localFileDownload !== false,
    disposed = false,
    pending = null;
  const bridges = [];
  const reset = () => {
    pending = null;
  };
  // 新版在应用服务就绪后才安装全局菜单，重连时也会替换入口。
  // 在事件捕获阶段接入，确保本次链接组件异步取回菜单项后仍在网页展示。
  let nativeMenu;
  function connectNativeMenu() {
    const original = window.showNativeContextMenu;
    if (typeof original !== 'function' || original === nativeMenu?.wrapped) return;
    nativeMenu = { original, wrapped: wrapMenu(original) };
    window.showNativeContextMenu = nativeMenu.wrapped;
  }

  // 两个入口使用同一份菜单项和选择结果，其他位置的菜单仍交给宿主。
  function wrapMenu(original) {
    return async function (items, position) {
      const source = pending;
      pending = null;
      if (
        disposed ||
        !source?.element.isConnected ||
        !Array.isArray(items) ||
        source.x !== position?.x ||
        source.y !== position?.y
      )
        return original.call(this, items, position);
      // 手机长按时将宿主菜单显示在当前网页，下载开关只控制追加的文件操作。
      if (!enabled || !source.file || !items.some(item => item.id === 'workspace-file-copy-path'))
        return source.touch ? menu.open(items, position, 'enhancements.localFileDownload.menu.linkActions')
          : original.call(this, items, position);
      const result = await menu.open(
        [...items, { type: 'separator' }, {
          id: DOWNLOAD,
          label: 'enhancements.localFileDownload.menu.download',
          translateLabel: true,
          enabled: true
        }],
        position
      );
      if (result?.id !== DOWNLOAD) return result;
      // 先让原菜单完成关闭和焦点恢复，再打开现有下载交互。
      setTimeout(() => {
        if (enabled && !disposed) void downloadFile(source.file);
      }, 0);
      return null;
    };
  }

  const capture = (event) => {
    pending = null;
    const touch = isLinkLongPress(event);
    if (disposed || (!enabled && !touch)) return;
    const reference = enabled && fileReference(event.target);
    if (!reference && !touch) return;
    connectNativeMenu();
    const element = reference?.element ?? event.target;
    const box = element.getBoundingClientRect();
    pending = {
      element,
      touch,
      file: reference?.file,
      x: event.type === 'contextmenu' ? event.clientX : box.left,
      y: event.type === 'contextmenu' ? event.clientY : box.bottom
    };
  };
  const keyboard = (event) => {
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) capture(event);
    else if (event.key === 'Escape') reset();
  };
  document.addEventListener('pointerdown', reset, true);
  document.addEventListener('contextmenu', capture, true);
  document.addEventListener('keydown', keyboard, true);
  window.addEventListener('blur', reset);
  return {
    update(value) {
      const next = value.enhancements.localFileDownload !== false;
      if (enabled === next) return;
      enabled = next;
      if (!enabled) {
        reset();
        menu.close();
      }
    },
    expose(name, value) {
      if (disposed || name !== 'electronBridge' || typeof value?.showContextMenu !== 'function')
        return value;
      const original = value.showContextMenu;
      const descriptors = Object.getOwnPropertyDescriptors(value);
      descriptors.showContextMenu = {
        ...descriptors.showContextMenu,
        value: wrapMenu(original.bind(value))
      };
      const wrapped = Object.create(Object.getPrototypeOf(value), descriptors);
      bridges.push({ name, original: value, wrapped });
      return wrapped;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      reset();
      menu.close();
      document.removeEventListener('pointerdown', reset, true);
      document.removeEventListener('contextmenu', capture, true);
      document.removeEventListener('keydown', keyboard, true);
      window.removeEventListener('blur', reset);
      if (nativeMenu && window.showNativeContextMenu === nativeMenu.wrapped)
        window.showNativeContextMenu = nativeMenu.original;
      for (const bridge of bridges)
        if (globalThis[bridge.name] === bridge.wrapped) globalThis[bridge.name] = bridge.original;
      bridges.length = 0;
    }
  };
}
