// 桌面请求层通常使用相对路径，完整地址仅匹配官方分析接口。
const analytics = /^(?:https:\/\/chatgpt\.com)?(?:\/backend-api)?\/wham\/analytics-events\/events\/?(?:[?#]|$)/;

export function blocksTelemetry(method, path) {
  return method === 'POST' && typeof path === 'string' && analytics.test(path);
}
