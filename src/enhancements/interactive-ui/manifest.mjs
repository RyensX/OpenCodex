// 在聊天 Portal 装配处复用官方已读取的片段和组件 key，保留其他沙箱的原始参数。
const webPatches = [{
  pattern: String.raw`(\.jsx\)\()([\w$]+,\{\.\.\.([\w$]+),dataDocument:[\w$]+,isActive:[\w$]+,scheme:[\w$]+\.[\w$]+\},[\w$]+)\)`,
  replacement: '${1}...(globalThis.__ocInlineVisualization?.(${3})??[${2}]))'
}];

export default { id: 'interactiveUI', icon: 'sparkles', defaultEnabled: true, order: 120, webPatches };
