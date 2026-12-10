// 共用的消息对象遍历，支持循环引用和 RPC 包装。
export function walkValues(root, visit) {
  const seen = new Set(), queue = [root]; let count = 0;
  while (queue.length && count++ < 10000) {
    const value = queue.pop(); if (!value || typeof value !== 'object' || seen.has(value)) continue;
    seen.add(value); visit(value);
    if (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype) queue.push(...Object.values(value));
  }
}
