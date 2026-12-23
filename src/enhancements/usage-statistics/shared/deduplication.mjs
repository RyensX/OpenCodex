// 客户端识别重复通知，启动器处理跨窗口重放。标识始终留在本机。
export function rememberMessage(ids, key) {
  ids.add(key);
  if (ids.size > 1000) ids.delete(ids.values().next().value);
}
