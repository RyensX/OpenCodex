// 只开放输出行，保留终端输入框和接管鼠标事件的程序原有行为。
const rows = '.xterm:not(.enable-mouse-events) .xterm-rows';

export function terminalCopy(enabled) {
  const style = document.createElement('style');
  style.textContent = `
    ${rows}, ${rows} * {
      -webkit-user-select: text;
      user-select: text;
      -webkit-touch-callout: default;
    }
  `;

  function onContextMenu(event) {
    // xterm 的右键处理会选中隐藏输入框。触屏长按时保留浏览器的原生选区和菜单。
    if (event.pointerType !== 'touch' || !event.target.closest(rows)) return;
    event.stopPropagation();

    // 输入框失焦时可能丢失首次长按的选区，仅在此时按触点恢复选词。
    const selection = window.getSelection();
    if (!selection.isCollapsed) return;
    const point = document.caretPositionFromPoint?.(event.clientX, event.clientY);
    if (point?.offsetNode.nodeType !== Node.TEXT_NODE || !event.target.contains(point.offsetNode)) return;
    const { offsetNode, offset } = point;
    const words = new Intl.Segmenter(undefined, { granularity: 'word' }).segment(offsetNode.textContent);
    const current = words.containing(offset);
    const word = current?.isWordLike ? current : words.containing(offset - 1);
    if (word?.isWordLike)
      selection.setBaseAndExtent(offsetNode, word.index, offsetNode, word.index + word.segment.length);
  }

  function onCopy(event) {
    // 让浏览器复制当前文字，避免 xterm 用上一次鼠标拖选的内容覆盖它。
    if (event.target.closest(rows) && !window.getSelection().isCollapsed) event.stopPropagation();
  }

  return {
    start() {
      if (!enabled) return;
      document.head.append(style);
      document.addEventListener('contextmenu', onContextMenu, true);
      document.addEventListener('copy', onCopy, true);
    },
    update(value) {
      if (enabled === value) return;
      enabled = value;
      if (enabled) this.start();
      else this.dispose();
    },
    dispose() {
      document.removeEventListener('contextmenu', onContextMenu, true);
      document.removeEventListener('copy', onCopy, true);
      style.remove();
    }
  };
}
