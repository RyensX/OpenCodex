// 从房间订阅的参数和消息过滤条件取得当前房间，保留原订阅和清理入口。
export const webPatches = [{
  pattern: String.raw`(checkConnection:([\w$]+)\?[^;]{1,120},subscribeToUpdates:[^{}]+\{.{0,600}?\blet [\w$]+=)([\w$]+)` +
    String.raw`(\(\{accountId:[\w$]+,userId:[\w$]+,\.\.\.[\w$]+,includeMessageBody:!0,includeActivityReply:!0,.{0,320}?\.roomId===([\w$]+))`,
  replacement: '${1}(${2}&&globalThis.__ocDotTyping?globalThis.__ocDotTyping(${3},${5}):${3})${4}'
}];
