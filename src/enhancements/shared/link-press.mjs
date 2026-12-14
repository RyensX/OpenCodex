// 两个插件共享事件身份，标记随事件对象一起释放。
const longPressEvents = new WeakSet();

export function markLinkLongPress(event) {
  longPressEvents.add(event);
}

export function isLinkLongPress(event) {
  return longPressEvents.has(event);
}
