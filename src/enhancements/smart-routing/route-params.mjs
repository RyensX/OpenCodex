// 网页 RPC 用数组标记 undefined，这类值不能当作协作模式或提交选项展开。
export function optionObject(value) {
  return value && !Array.isArray(value) ? value : undefined;
}

// 原生提交优先读取协作模式，保留计划模式、开发者指令等原有字段。
export function routedMode(mode, route) {
  const current = optionObject(mode);
  return {
    mode: 'default',
    ...current,
    settings: {
      developer_instructions: null,
      ...current?.settings,
      model: route.model,
      reasoning_effort: route.effort
    }
  };
}

export function routedParams(params, route, mode = optionObject(params.collaborationMode)) {
  const next = { ...params };
  if (mode) next.collaborationMode = routedMode(mode, route);
  if (!mode || params.model != null) next.model = route.model;
  if (!mode || params.effort != null) next.effort = route.effort;
  if ('reasoningEffort' in params) next.reasoningEffort = route.effort;
  if ('firstTurnReasoningEffort' in params) next.firstTurnReasoningEffort = route.effort;
  return next;
}

// 原生准备回调可能从会话设置重新生成请求。只改本轮请求，不回写会话模型。
export function preparedRequest(value) {
  return value?.start?.request ?? value?.steer?.userMessageAdmissionStart?.request;
}

export function routePrepared(value, route) {
  if (!route || !preparedRequest(value)) return value;
  function routedStart(start) {
    const request = start.request;
    const mode = optionObject(request.collaborationMode) ?? optionObject(value.resume?.collaborationMode);
    return { ...start, request: routedParams(request, route, mode ?? { mode: 'default' }) };
  }
  const next = { ...value };
  if (value.start?.request) next.start = routedStart(value.start);
  const admission = value.steer?.userMessageAdmissionStart;
  if (admission?.request) next.steer = { ...value.steer, userMessageAdmissionStart: routedStart(admission) };
  return next;
}
