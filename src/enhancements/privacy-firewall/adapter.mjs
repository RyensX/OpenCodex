// 同时识别桌面 JSON 请求与流式请求能力，排除只有同名方法的其他 SDK。
export function requestPrototype(objects, remember) {
  const target = objects.find(value =>
    Object.hasOwn(value, 'sendRequest') &&
    Object.getOwnPropertyDescriptor(value, 'sendRequest').writable &&
    ['sendRequest', 'post', 'fetchJson', 'cancelStream'].every(name =>
      typeof Object.getOwnPropertyDescriptor(value, name)?.value === 'function'));
  if (target) remember?.(target);
  return target;
}

// 与桌面 sendRequest 的无内容响应保持一致，结束本次上报。
export function noContent() {
  return Promise.resolve({ status: 204, headers: {}, body: null });
}
