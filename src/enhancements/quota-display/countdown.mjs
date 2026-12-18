import { quotaTips } from './source.mjs';

const attribute = 'data-oc-quota-countdown';
export const countdownCSS = `[${attribute}] { white-space: nowrap; } [${attribute}]::after { content: attr(${attribute}); }`;

// 与原生提示使用同一语言，保留宿主已有的百分比和分隔样式。
function formatCountdown(ms, chinese) {
  const minutes = Math.floor(ms / 60000);
  const values = minutes
    ? [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60]
    : [0, 0, 0, Math.ceil(ms / 1000)];
  const units = chinese ? ['天', '小时', '分钟', '秒'] : ['d', 'h', 'm', 's'];
  const duration = values.map((value, i) => value ? value + units[i] : '').filter(Boolean).join(chinese ? '' : ' ');
  return chinese ? ` · ${duration}后重置` : ` · Resets in ${duration}`;
}

export function quotaCountdown(schedule) {
  const observer = new MutationObserver(schedule);
  const active = new Set();
  let timer;

  function clear() {
    clearTimeout(timer);
    observer.disconnect();
    for (const node of active) node.removeAttribute(attribute);
    active.clear();
  }

  function render() {
    clearTimeout(timer);
    observer.disconnect();
    const stale = new Set(active);
    const now = Date.now();
    let delay = Infinity;
    for (const { node, resetAt } of quotaTips()) {
      const ms = resetAt - now;
      if (ms <= 0) continue;
      active.add(node);
      stale.delete(node);
      const text = formatCountdown(ms, /\p{Script=Han}/u.test(node.textContent));
      if (node.getAttribute(attribute) !== text) node.setAttribute(attribute, text);
      // 切换圆弧时宿主可能只更新文本节点，沿用同一个提示容器。
      observer.observe(node, { subtree: true, characterData: true });
      delay = Math.min(delay, ms >= 60000 ? ms % 60000 + 1 : ms % 1000 || 1000);
    }
    for (const node of stale) {
      node.removeAttribute(attribute);
      active.delete(node);
    }
    if (active.size) timer = setTimeout(schedule, delay);
  }

  return { render, clear };
}
