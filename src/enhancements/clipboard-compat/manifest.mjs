// 默认启用，仅在网页端装配。
export default { id: 'clipboardCompat', icon: 'copy', defaultEnabled: true, order: 76 };

// 仅替换稳定的服务方法调用，开关关闭时沿用原接收者；不依赖模块名或打包文件名。
export const webPatches = [{
  pattern: String.raw`(^|[^\w$?.])((?:[\w$]+\.)*appServices\.clipboard)\.writeText\(`,
  replacement: '${1}(globalThis.__ocClipboard||${2}).writeText('
}];
