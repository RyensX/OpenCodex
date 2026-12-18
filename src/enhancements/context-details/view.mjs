import { currentThreadId, isUsageId } from '../shared/threads.mjs';
import { formatTokens } from '../shared/token-format.mjs';
import { locale } from '../../i18n.mjs';
import { t } from './i18n.mjs';

const TITLE = 'enhancements.contextDetails.title';
const PANEL_ID = 'oc-context-details';
const TRIGGER = 'span.icon-xs[role="img"][aria-label],[data-oc-context-trigger]';
const CONTROL_ATTRIBUTES = ['role', 'tabindex', 'aria-expanded', 'aria-controls'];
const CATEGORIES = [
  ['messages', 'enhancements.contextDetails.legend.messages', '#2563eb'],
  ['systemPrompt', 'enhancements.contextDetails.legend.systemPrompt', '#c9541c'],
  ['systemTools', 'enhancements.contextDetails.legend.systemTools', '#11877f'],
  ['subagents', 'enhancements.contextDetails.legend.subagents', '#6366e8'],
  ['skills', 'enhancements.contextDetails.legend.skills', '#866d50'],
  ['plugins', 'enhancements.contextDetails.legend.plugins', '#8855dc'],
  ['rules', 'enhancements.contextDetails.legend.rules', '#778aa4'],
  ['mcpTools', 'enhancements.contextDetails.legend.mcpTools', '#506780']
];
const CSS = `
  [data-oc-context-trigger] { cursor: pointer; touch-action: manipulation; }
  [data-oc-context-native] { visibility: hidden !important; }
  [data-oc-context-panel] {
    position: fixed;
    z-index: 1100;
    box-sizing: border-box;
    inline-size: min(22rem, calc(100vw - 16px));
    max-block-size: calc(100dvh - 16px);
    overflow-y: auto;
    padding: 14px;
    border: 1px solid var(--color-token-border-default, #8885);
    border-radius: 12px;
    background: var(--color-token-main-surface-primary, var(--app-color-background-surface, var(--color-token-bg-primary, Canvas)));
    color: var(--color-token-text-primary, CanvasText);
    box-shadow: 0 6px 20px #0003;
    pointer-events: none;
    font-size: 12px;
    line-height: 1.4;
    font-variant-numeric: tabular-nums;
  }
  [data-oc-context-panel][data-pinned] { pointer-events: auto; }
  [data-oc-context-panel] .oc-context-summary,
  [data-oc-context-panel] .oc-context-heading,
  [data-oc-context-panel] .oc-context-total {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  [data-oc-context-panel] .oc-context-heading { margin-block-end: 9px; }
  [data-oc-context-panel] .oc-context-caption strong { font-size: inherit; }
  [data-oc-context-panel] .oc-context-heading strong { font-size: 13px; }
  [data-oc-context-panel] .oc-context-total strong { font-size: 14px; }
  [data-oc-context-panel] .oc-context-muted,
  [data-oc-context-panel] .oc-context-count { color: var(--color-token-text-secondary, #737373); }
  [data-oc-context-panel] .oc-context-badge {
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--color-token-bg-secondary, #8882);
    white-space: nowrap;
  }
  [data-oc-context-panel] .oc-context-bar {
    display: flex;
    block-size: 7px;
    overflow: hidden;
    margin-block: 8px 7px;
    border-radius: 999px;
    background: var(--color-token-border-default, #8883);
  }
  [data-oc-context-panel] .oc-context-bars-part { min-inline-size: 0; }
  [data-oc-context-panel] .oc-context-caption { margin-block: 8px 2px; font-size: 11px; }
  [data-oc-context-panel] .oc-context-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(5ch, auto) minmax(6ch, auto);
    align-items: center;
    gap: 10px;
    min-block-size: 23px;
  }
  [data-oc-context-panel] .oc-context-label { display: flex; align-items: center; gap: 7px; }
  [data-oc-context-panel] .oc-context-count,
  [data-oc-context-panel] .oc-context-rate { text-align: end; white-space: nowrap; }
  [data-oc-context-panel] .oc-context-swatch {
    flex: none;
    inline-size: 8px;
    block-size: 8px;
    border-radius: 2px;
  }
  [data-oc-context-panel] .oc-context-cache {
    margin-block-start: 9px;
    padding-block-start: 2px;
    border-block-start: 1px solid var(--color-token-border-default, #8885);
  }
  [data-oc-context-panel] .oc-context-speed {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
    margin-block-start: 9px;
    padding-block-start: 8px;
    border-block-start: 1px solid var(--color-token-border-default, #8885);
  }
`;

function reactData(node, prefix) {
  const key = Object.keys(node).find(name => name.startsWith(prefix));
  return key ? node[key] : undefined;
}

function contextOf(anchor) {
  let fiber = reactData(anchor, '__reactFiber$');
  const props = reactData(anchor, '__reactProps$');
  if (props && fiber?.alternate?.memoizedProps === props) fiber = fiber.alternate;
  let usage, threadId, hostId;
  for (; fiber; fiber = fiber.return) {
    const value = fiber.memoizedProps;
    const context = value?.contextUsage;
    // 原生图标把精确用量放在组件属性里，百分比提示文字已经取整。
    if (!usage && context?.contextWindow > 0 && Number.isFinite(context.usedTokens)) {
      usage = context;
    }
    const id = value?.conversationId ?? value?.threadId;
    if (usage && !threadId && isUsageId(id)) {
      threadId = id.toLowerCase();
      hostId = value.hostId;
    }
  }
  if (usage) return { anchor, usage, threadId: hostId && hostId !== 'local' ? null : threadId ?? currentThreadId() };
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function percentageTenths(tokens, total) {
  // 先截断到十分之一个百分点，再补齐一位小数。
  return total ? Math.trunc(tokens * 1000 / total) : 0;
}

function percentage(tokens, total) {
  const tenths = percentageTenths(tokens, total);
  return (tenths / 10).toFixed(1) + '%';
}
const remainingColor = 'var(--color-token-border-default, #8884)';

function bar(rows) {
  const track = element('div', 'oc-context-bar');
  track.setAttribute('aria-hidden', 'true');
  for (const [, value, color] of rows) {
    if (!value) continue;
    const part = element('span', 'oc-context-bars-part');
    part.style.flexGrow = value;
    part.style.flexBasis = '0';
    part.style.backgroundColor = color;
    track.append(part);
  }
  return track;
}

function row([label, tokens, color], total, amount) {
  const item = element('div', 'oc-context-row');
  const name = element('span', 'oc-context-label');
  const swatch = element('span', 'oc-context-swatch');
  swatch.style.backgroundColor = color;
  name.append(swatch, t(label));
  // 费用行按原始金额计算占比，沿用面板截断到一位小数的规则。
  const share = total == null ? null : percentage(amount ?? tokens, total);
  const rate = element('span', 'oc-context-rate');
  rate.append(element('strong', '', amount == null ? (share ?? '—') : formatAmount(amount)));
  // 费用占比紧跟金额，避免与中间列的 Token 数混淆。
  if (amount != null && share != null) rate.append(element('span', 'oc-context-muted', ` (${share})`));
  item.append(name, element('span', 'oc-context-count', formatTokens(tokens)), rate);
  return item;
}

const COST_ITEMS = [
  ['input', '#287abb'], ['cacheRead', '#11877f'],
  ['cacheWrite', '#b96316'], ['output', '#8855dc']
];

function formatAmount(value) {
  return value > 0 && value < 0.0001 ? '<$0.0001' : '$' + value.toFixed(4);
}

// 仅将标题设为灰色，右侧总计继承面板的主文字颜色。
function sectionCaption(label, total) {
  const heading = element('div', 'oc-context-caption oc-context-summary');
  heading.append(element('span', 'oc-context-muted', t(label)));
  if (total != null) heading.append(element('strong', '', total));
  return heading;
}

function costSection(cost, includeSubagents) {
  const section = element('div', 'oc-context-cache');
  const key = 'enhancements.contextDetails.cost.';
  const priced = Object.values(cost.tokens).some(Boolean);
  const total = priced || !cost.missing ? formatAmount(cost.total) : null;
  // 缺价时保留小计标题，避免把部分费用显示为会话总价。
  const title = includeSubagents ? 'titleWithAgents' : 'title';
  section.append(sectionCaption(key + (cost.missing && priced ? 'partial' : title), total));
  if (total != null) {
    // 条形图按费用占比分配宽度，明细中间列仍显示对应的 Token 数。
    const items = COST_ITEMS.filter(([name]) => cost[name] > 0);
    if (items.length) section.append(bar(items.map(([name, color]) => [name, cost[name], color])));
    for (const [name, color] of items) {
      section.append(row([key + name, cost.tokens[name], color], cost.total, cost[name]));
    }
  }
  if (cost.missing) {
    section.append(element('div', 'oc-context-caption oc-context-muted', t(key + (priced ? 'missing' : 'unavailable'))));
  }
  return section;
}

function contextRows(used, breakdown) {
  if (!breakdown) return [];
  const parts = CATEGORIES.map(([id, label, color]) => [label, breakdown[id] ?? 0, color]);
  const estimated = parts.reduce((sum, [, tokens]) => sum + tokens, 0);
  // 分项都是估算值，超过原生占用时按比例缩放，保持条形图与总量一致。
  const scale = estimated > used ? used / estimated : 1;
  let rest = used;
  const rows = [];
  for (const [label, tokens, color] of parts) {
    const value = Math.min(rest, Math.round(tokens * scale));
    if (value > 0) rows.push([label, value, color]);
    rest -= value;
  }
  if (rest > 0) rows.push(['enhancements.contextDetails.legend.uncategorized', rest, '#86909d']);
  return rows;
}

function renderContent(panel, usage, history, cache, loading, includeSubagents) {
  const capacity = usage.contextWindow, used = Math.max(0, Math.min(usage.usedTokens, capacity));
  const details = contextRows(used, history?.breakdown);
  const remaining = ['enhancements.contextDetails.legend.remaining', capacity - used, remainingColor];
  const usageRows = details.length ? details.concat([remaining]) : [remaining];
  const segments = details.length ? usageRows : [['enhancements.contextDetails.legend.used', used, CATEGORIES[0][2]], remaining];
  const heading = element('div', 'oc-context-heading');
  heading.append(element('strong', '', t(TITLE)));
  if (history) heading.append(element('span', 'oc-context-muted oc-context-badge',
    t('enhancements.contextDetails.panel.compactions', { count: history.compactions })));
  const total = element('div', 'oc-context-total');
  total.append(element('strong', '', t('enhancements.contextDetails.panel.usedPercent', { rate: percentage(used, capacity) })),
    element('span', 'oc-context-muted', t('enhancements.contextDetails.panel.tokenCount', {
      used: formatTokens(used), capacity: formatTokens(capacity)
    })));
  panel.replaceChildren(heading, total, bar(segments));
  if (loading) {
    const status = element('div', 'oc-context-label oc-context-muted', t('enhancements.contextDetails.panel.loading'));
    status.setAttribute('role', 'status');
    panel.append(status);
  }
  // 按界面显示精度隐藏零占比分项，条形图仍使用完整数据。
  for (const item of usageRows) {
    if (percentageTenths(item[1], capacity) > 0) panel.append(row(item, capacity));
  }
  // 累计用量独立展示，窗口容量与分项始终来自当前线程。
  if (history?.missingAgents) panel.append(sectionCaption('enhancements.contextDetails.incomplete'));
  const agents = history?.agents;
  if (agents) {
    const section = element('div', 'oc-context-cache');
    const rows = [
      ['enhancements.contextDetails.primary', agents.primary.total, '#287abb', agents.primary.cost],
      ['enhancements.contextDetails.children', agents.children.total, '#11877f', agents.children.cost]
    ];
    // 条形图按 Token 分段；右侧只在费用完整且非零时显示费用占比。
    const costTotal = history.cost && !history.cost.missing && history.cost.total > 0 ? history.cost.total : null;
    section.append(sectionCaption('enhancements.contextDetails.combined', formatTokens(agents.total)), bar(rows),
      ...rows.map(item => row(item, costTotal, item[3])));
    if (history.unassignedRequests) {
      section.append(element('div', 'oc-context-muted', t('enhancements.contextDetails.unassigned', { count: history.unassignedRequests })));
    }
    panel.append(section);
  }
  // 按实际子线程判断，已创建但尚未上报用量的子线程也计入范围。
  const showAgentScope = includeSubagents && history?.agentThreads?.length > 0;
  if (cache?.input > 0) {
    const hit = Math.max(0, Math.min(cache.cached, cache.input));
    const rows = [['enhancements.contextDetails.cache.hit', hit, '#287abb'], ['enhancements.contextDetails.cache.uncached', cache.input - hit, '#b96316']];
    const section = element('div', 'oc-context-cache');
    const title = showAgentScope ? 'sessionTotalWithAgents' : 'sessionTotal';
    section.append(sectionCaption('enhancements.contextDetails.cache.' + title, formatTokens(cache.input)), bar(rows),
      ...rows.map(item => row(item, cache.input)));
    panel.append(section);
  }
  if (history?.cost) panel.append(costSection(history.cost, showAgentScope));
  const generation = history?.generation;
  // 用会话合计的 Token 和耗时算平均速度，短轮次不会被放大。
  const speed = generation?.durationMs > 0
    ? (generation.outputTokens * 1000 / generation.durationMs).toFixed(1) + ' Token/s'
    : t('enhancements.contextDetails.speed.unavailable');
  const value = generation?.timedTurns < generation?.turns
    ? t('enhancements.contextDetails.speed.coverage', { speed, timed: generation.timedTurns, total: generation.turns })
    : speed;
  const speedRow = element('div', 'oc-context-speed');
  speedRow.title = t('enhancements.contextDetails.speed.estimate');
  speedRow.append(element('span', '', t('enhancements.contextDetails.speed.title')), element('strong', '', value));
  panel.append(speedRow);
}

export function contextDetailsView(schedule) {
  const controls = new Map();
  const style = element('style', '', CSS);
  style.dataset.ocFeature = 'context-details';
  let hovered, focused, pinned, panel, panelAnchor, rendered, native;

  function attach(anchor) {
    if (!controls.has(anchor)) {
      if (!contextOf(anchor)) return;
      controls.set(anchor, CONTROL_ATTRIBUTES.map(name => [name, anchor.getAttribute(name)]));
      anchor.dataset.ocContextTrigger = '';
      anchor.setAttribute('role', 'button');
      anchor.tabIndex = 0;
      anchor.setAttribute('aria-expanded', 'false');
    }
    return anchor;
  }

  function detach(anchor, attributes) {
    for (const [name, value] of attributes) {
      if (value == null) anchor.removeAttribute(name);
      else anchor.setAttribute(name, value);
    }
    delete anchor.dataset.ocContextTrigger;
    controls.delete(anchor);
  }

  function targetOf(event) {
    const anchor = event.target.closest?.(TRIGGER);
    return anchor && attach(anchor);
  }

  function toggle(anchor) {
    if (pinned === anchor) {
      pinned = hovered = focused = undefined;
    } else {
      pinned = anchor;
    }
    schedule();
  }

  function onPointerOver(event) {
    if (event.pointerType === 'touch') return;
    const anchor = targetOf(event);
    if (anchor && !anchor.contains(event.relatedTarget)) {
      hovered = anchor;
      schedule();
    }
  }

  function onPointerOut(event) {
    if (hovered?.contains(event.target) && !hovered.contains(event.relatedTarget)) {
      hovered = undefined;
      schedule();
    }
  }

  function onFocusIn(event) {
    const anchor = targetOf(event);
    if (anchor?.matches(':focus-visible')) {
      focused = anchor;
      schedule();
    }
  }

  function onFocusOut(event) {
    if (focused === event.target) {
      focused = undefined;
      schedule();
    }
  }

  function onClick(event) {
    const anchor = targetOf(event);
    if (anchor) toggle(anchor);
    else if (pinned && !panel?.contains(event.target)) {
      pinned = hovered = focused = undefined;
      schedule();
    }
  }

  function onKeyDown(event) {
    if (event.key === 'Escape' && (pinned || hovered || focused)) {
      if (pinned || focused) {
        event.preventDefault();
        event.stopPropagation();
      }
      pinned = hovered = focused = undefined;
      schedule();
    } else if (event.key === 'Enter' || event.key === ' ') {
      const anchor = targetOf(event);
      if (anchor) {
        event.preventDefault();
        if (!event.repeat) toggle(anchor);
      }
    }
  }

  const onLayout = () => { if (panel) schedule(); };
  const events = [
    ['pointerover', onPointerOver], ['pointerout', onPointerOut],
    ['focusin', onFocusIn], ['focusout', onFocusOut],
    ['click', onClick], ['keydown', onKeyDown], ['scroll', onLayout]
  ];

  function nativeTooltip() {
    for (const body of document.querySelectorAll('[class*="Tooltip-"] [class~="w-38"]')) {
      const title = reactData(body, '__reactProps$')?.children?.[0];
      // 原生提示用同一国际化 ID 渲染标题，定位与界面语言无关。
      if (title?.props?.id === 'composer.contextWindowUsageLabel') return body.closest('[class*="Tooltip-"]');
    }
  }

  function suppressNative(next) {
    if (native === next) return;
    native?.removeAttribute('data-oc-context-native');
    native = next;
    native?.setAttribute('data-oc-context-native', '');
  }

  function position(anchor) {
    const gap = 8;
    const target = anchor.getBoundingClientRect(), box = panel.getBoundingClientRect();
    const left = target.left + (target.width - box.width) / 2;
    const top = target.top - box.height - gap;
    panel.style.left = Math.max(gap, Math.min(left, window.innerWidth - box.width - gap)) + 'px';
    panel.style.top = (top >= gap ? top : Math.max(gap,
      Math.min(target.bottom + gap, window.innerHeight - box.height - gap))) + 'px';
  }

  function hide() {
    if (panelAnchor && controls.has(panelAnchor)) {
      panelAnchor.setAttribute('aria-expanded', 'false');
      panelAnchor.removeAttribute('aria-controls');
    }
    panel?.remove();
    panel = panelAnchor = rendered = undefined;
  }

  return {
    start() {
      document.head.append(style);
      for (const [name, handler] of events) document.addEventListener(name, handler, true);
      window.addEventListener('resize', onLayout);
      schedule();
    },
    target() {
      for (const anchor of document.querySelectorAll(TRIGGER)) attach(anchor);
      if (pinned && !pinned.isConnected) pinned = undefined;
      if (hovered && !hovered.isConnected) hovered = undefined;
      if (focused && !focused.isConnected) focused = undefined;
      for (const [anchor, attributes] of controls) {
        if (!anchor.isConnected) detach(anchor, attributes);
      }
      // 详情固定或关闭后也隐藏对应的原生提示，避免同一图标出现两张卡片。
      suppressNative(controls.size ? nativeTooltip() : undefined);
      const anchor = pinned ?? hovered ?? focused;
      return anchor && contextOf(anchor);
    },
    render({ anchor, usage }, history, cache, loading, includeSubagents) {
      if (panelAnchor !== anchor) {
        hide();
        panel = element('div');
        panel.id = PANEL_ID;
        panel.dataset.ocContextPanel = '';
        panelAnchor = anchor;
        anchor.setAttribute('aria-expanded', 'true');
        anchor.setAttribute('aria-controls', PANEL_ID);
        document.body.append(panel);
      }
      const fixed = pinned === anchor;
      panel.toggleAttribute('data-pinned', fixed);
      panel.setAttribute('role', fixed ? 'region' : 'tooltip');
      panel.lang = locale();
      panel.setAttribute('aria-label', t(TITLE));
      const key = JSON.stringify([locale(), usage.usedTokens, usage.contextWindow, history, cache, loading, includeSubagents]);
      if (key !== rendered) {
        renderContent(panel, usage, history, cache, loading, includeSubagents);
        rendered = key;
      }
      position(anchor);
    },
    hide,
    dispose() {
      hide();
      suppressNative(undefined);
      for (const [name, handler] of events) document.removeEventListener(name, handler, true);
      window.removeEventListener('resize', onLayout);
      for (const [anchor, attributes] of controls) detach(anchor, attributes);
      style.remove();
      hovered = focused = pinned = undefined;
    }
  };
}
