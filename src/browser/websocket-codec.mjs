// 每条二进制消息是一个独立的 gzip 流，文本消息仍沿用原来的 JSON 格式
const threshold = 1024;
const maxBytes = 32 * 1024 * 1024;

export function supportsGzip() {
  return typeof CompressionStream === 'function' && typeof DecompressionStream === 'function' &&
    typeof Blob === 'function' && typeof Blob.prototype.stream === 'function' &&
    typeof Response === 'function' && typeof TextDecoder === 'function';
}

// 无需压缩时同步返回原文，避免小消息推迟到下一个微任务
export function encodeMessage(text) {
  // 一个 UTF-16 码元至多占三个 UTF-8 字节，短控制消息不需要创建 Blob
  if (text.length * 3 < threshold) return text;
  try {
    const source = new Blob([text]);
    if (source.size < threshold || source.size > maxBytes) return text;
    const stream = source.stream().pipeThrough(new CompressionStream('gzip'));
    return new Response(stream).arrayBuffer().then(
      packed => packed.byteLength < source.size ? packed : text,
      () => text
    );
  } catch {
    return text;
  }
}

export async function decodeMessage(blob, limit = maxBytes) {
  // 逐块计数，避免先完整展开再检查大小
  if (blob.size > limit) throw new RangeError('Compressed WebSocket message too large');
  const reader = blob.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > limit) throw new RangeError('Decompressed WebSocket message too large');
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}
