import { noContent } from './adapter.mjs';
import { blocksTelemetry } from './rules.mjs';

export function interceptTelemetry(target, onBlock) {
  if (!target) return;
  const original = target.sendRequest;
  let enabled = true;

  // 仅判断方法和路径，不解析请求体。其余调用保留原接收者及所有参数。
  function sendRequest(method, path) {
    if (!enabled || !blocksTelemetry(method, path)) return original.apply(this, arguments);
    onBlock();
    return noContent();
  }

  target.sendRequest = sendRequest;
  const installed = () => target.sendRequest === sendRequest;
  return {
    installed,
    dispose() {
      // 如其他模块随后包装了同一方法，保留其入口并停用本层拦截。
      enabled = false;
      if (installed()) target.sendRequest = original;
    }
  };
}
