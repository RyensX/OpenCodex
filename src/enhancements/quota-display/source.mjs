// 宿主属性结构集中在这里适配，视图只使用各窗口的剩余额度。
function includedQuota(children) {
  for (const child of Array.isArray(children) ? children : [children]) {
    const props = child?.props;
    if (props?.source?.kind === 'included') return props.remaining;
    if (props?.children == null) continue;
    const remaining = includedQuota(props.children);
    if (remaining) return remaining;
  }
}

export function remainingWindows(button) {
  if (!button) return [];
  // 按钮的已提交属性携带两个额度窗口的数值，悬停提示与圆环共用这份数据。
  const key = Object.keys(button).find(name => name.startsWith('__reactProps$'));
  const remaining = includedQuota(button[key]?.children);
  return [remaining?.fiveHour, remaining?.weekly].filter(Number.isFinite).map(Math.round);
}
