const types = new Map([
  ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'],
  ['webp', 'image/webp'], ['gif', 'image/gif'], ['svg', 'image/svg+xml'],
  ['avif', 'image/avif'], ['bmp', 'image/bmp'], ['ico', 'image/x-icon'],
  ['heic', 'image/heic'], ['heif', 'image/heif'], ['tif', 'image/tiff'], ['tiff', 'image/tiff']
]);

export function imageType(fileName) {
  return types.get(/\.([^.]+)$/.exec(fileName)?.[1].toLowerCase());
}

export async function downloadImage({ fileName, source }, type) {
  // 官方流以 null 标记结束，直接拼接原始字节，保留动画、透明度和元数据。
  const chunks = [];
  while (true) {
    const chunk = await source.readChunk();
    if (chunk === null) break;
    chunks.push(chunk);
  }
  const url = URL.createObjectURL(new Blob(chunks, { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  document.body.append(link);
  try {
    link.click();
    // 查看器根据 path 判断是否已发起保存，浏览器只提供建议文件名。
    return { path: fileName };
  } finally {
    link.remove();
    // 给浏览器留出异步接管下载的时间。
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
