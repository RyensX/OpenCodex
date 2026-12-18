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

// 以原生消息 ID 区分两个提示，百分比相同或仅有周额度时也能对应正确的窗口。
const windowSeconds = new Map([
  ['ambientUsage.footer.fiveHourRemaining', 5 * 3600],
  ['ambientUsage.footer.weeklyRemaining', 7 * 86400],
  ['ambientUsage.meter.fiveHourRemainingTooltip', 5 * 3600],
  ['ambientUsage.meter.weeklyRemainingTooltip', 7 * 86400]
]);

export function quotaTips() {
  const tips = [];
  for (const node of document.querySelectorAll('[role="tooltip"] span, span.whitespace-nowrap.tabular-nums')) {
    const keys = Object.keys(node);
    const props = node[keys.find(key => key.startsWith('__reactProps$'))];
    const seconds = windowSeconds.get(props?.children?.props?.id);
    if (!seconds) continue;

    // 浮层通过 Portal 挂载，沿 React 组件树查找所属额度菜单的用量快照。
    let fiber = node[keys.find(key => key.startsWith('__reactFiber$'))];
    let menu;
    while (fiber) {
      if (fiber.memoizedProps?.usage?.rate_limit) menu = fiber;
      if (!fiber.return) break;
      fiber = fiber.return;
    }
    if (!menu) continue;
    const current = fiber.stateNode.current === fiber ? menu : menu.alternate;
    const limits = current?.memoizedProps.usage?.rate_limit;
    if (!limits) continue;
    // 与宿主一致，按窗口时长匹配，允许一分钟的时间差。
    const window = [limits.primary_window, limits.secondary_window]
      .find(item => item && Math.abs(item.limit_window_seconds - seconds) <= 60);
    if (window?.reset_at) tips.push({ node, resetAt: window.reset_at * 1000 });
  }
  return tips;
}
