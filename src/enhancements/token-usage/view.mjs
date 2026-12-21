import { detailTooltip, detailTooltipCss } from '../shared/detail-tooltip.mjs';
import { ACTIONS, TURN, USER, replyActions, turnScope } from '../shared/reply-actions.mjs';
import { currentThreadId, isUsageId } from '../shared/threads.mjs';
import { t } from './i18n.mjs';
import { USAGE_LOADING } from './badge.mjs';

// 原生回复操作行内的时间为主锚点，旧客户端也可能使用原生 time 元素。
const TIME = ':is(time,span[data-markdown-copy="exclude"].text-xs.text-tertiary[title]):not([data-oc-usage])';
const FINAL = '[data-conversation-role="assistant"][data-final-response]:not([data-final-response="false"])';
const TIMELINE = '[data-app-action-timeline-scroll],.thread-scroll-container,[data-thread-find-target="conversation"]';
const NEWER_TURNS = 'data-virtualized-turns-below';
const ALWAYS_VISIBLE = 'data-oc-usage-always-visible';
const RIGHT_PANEL = '[data-app-shell-tab-panel-controller="right"]';

function replyThreadId(scope, mainThreadId) {
  const panel = scope.closest(RIGHT_PANEL);
  if (!panel && !scope.closest('[data-rail-chat-transcript]')) return mainThreadId;
  // 侧栏与主聊天共用路由。只读取当前面板的输入框，子智能体缺少输入框时按轮次查日志。
  const id = panel?.querySelector('[data-conversation-id]')?.dataset.conversationId?.replace(/^local:/, '');
  return isUsageId(id) ? id.toLowerCase() : null;
}

function findTargets() {
  const targets = new Map();
  for (const { row, id, scope } of replyActions()) {
    const time = row.querySelector(TIME);
    targets.set(scope, { id, anchor: time ?? row, beside: Boolean(time) });
  }
  for (const reply of document.querySelectorAll(FINAL)) {
    const { id, scope } = turnScope(reply);
    if (!id || targets.has(scope) || reply.closest(USER)) continue;
    const time = reply.querySelector(TIME);
    targets.set(scope, { id, anchor: time ?? reply, beside: Boolean(time) });
  }
  return targets;
}

function timelineOf(element) {
  return element.closest(TIMELINE) ?? document.body;
}

function latestReplies(targets) {
  if (!targets.size) return [];
  // 虚拟列表标记下面还有回复时，已挂载的最后一条仍是历史回复。
  const incomplete = new Set(
    [...document.querySelectorAll(`[${NEWER_TURNS}]:not([${NEWER_TURNS}="false"])`)].map(timelineOf)
  );
  const latest = new Map();
  for (const scope of targets.keys()) {
    const timeline = timelineOf(scope);
    if (incomplete.has(timeline)) continue;
    const previous = latest.get(timeline);
    if (!previous || (previous.compareDocumentPosition(scope) & Node.DOCUMENT_POSITION_FOLLOWING)) {
      latest.set(timeline, scope);
    }
  }
  return latest.values();
}

function painted(element) {
  if (element.checkVisibility) {
    return element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true });
  }
  for (let node = element; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.opacity === '0' || style.visibility !== 'visible' || style.display === 'none') return false;
  }
  return true;
}

export function usageView(schedule) {
  const badges = new Map(), intersecting = new Set();
  const tooltip = detailTooltip('usage');
  let observer, attributes, hoveredBadge, forced = new Set();
  const trackIntersection = entries => {
    for (const entry of entries) {
      if (entry.isIntersecting && entry.intersectionRatio > 0) intersecting.add(entry.target);
      else intersecting.delete(entry.target);
    }
    schedule();
  };
  const events = ['visibilitychange', 'pointerover', 'pointerout', 'focusin', 'focusout', 'transitionend', 'animationend'];
  const style = document.createElement('style');
  style.dataset.opencodex = 'enhancements';
  style.dataset.ocFeature = 'token-usage';
  // 保留时间后的两个空格和各项统计之间的两个空格。
  style.textContent = `[data-oc-usage]{white-space:pre}
    /* 让整个标签与相邻统计文字垂直居中对齐。 */
    [data-oc-usage-model]{display:inline-flex;align-items:center}
    [data-oc-usage-model]::before{
      content:attr(data-oc-usage-model);
      line-height:1.4;
      margin-inline-start:0.5em;
      /* 用主题次级文字色区分模型与统计数字。 */
      color:var(--color-token-text-secondary, #737373);
      background:color-mix(in srgb, currentColor 10%, transparent);
      border-radius:4px;
      padding:1px 5px;
      font-size:9.5px;
      font-weight:600;
    }
    /* 触屏长按查看详情时，只禁止选中统计文字，保留消息正文的复制能力。 */
    @media (any-pointer: coarse) {
      [data-oc-usage], [data-oc-usage-tooltip], [data-oc-usage-tooltip] * {
        -webkit-touch-callout: none;
        -webkit-user-select: none;
        user-select: none;
      }
    }
    [${ALWAYS_VISIBLE}]{opacity:1!important;visibility:visible!important}
    ${ACTIONS}[${ALWAYS_VISIBLE}] [class~="opacity-(--actions-opacity)"]{--actions-opacity:1!important}
    ${ACTIONS}[${ALWAYS_VISIBLE}] .opacity-0:is([class~="group-hover:opacity-100"],[class~="group-focus-within:opacity-100"]){opacity:1!important}
    ${detailTooltipCss('usage')}`;
  const applyForcedVisibility = (next) => {
    for (const node of forced) if (!next.has(node)) node.removeAttribute(ALWAYS_VISIBLE);
    for (const node of next) if (!forced.has(node)) node.setAttribute(ALWAYS_VISIBLE, '');
    forced = next;
  };
  const remove = (scope, badge) => {
    if (hoveredBadge === badge) hoveredBadge = undefined;
    observer?.unobserve(badge);
    intersecting.delete(badge);
    badge.remove();
    badges.delete(scope);
  };

  return {
    isHovered: badge => hoveredBadge === badge,
    showTooltip: tooltip.render,
    start() {
      document.head.append(style);
      for (const event of events) document.addEventListener(event, schedule, true);
    },
    visible(enabled) {
      const targets = enabled ? findTargets() : new Map();
      for (const [scope, badge] of badges) {
        const target = targets.get(scope);
        if (!target || target.id !== badge.dataset.ocUsage
          || (target.beside ? target.anchor.nextElementSibling !== badge : badge.parentElement !== target.anchor)) {
          remove(scope, badge);
        }
      }
      for (const [scope, { id, anchor, beside }] of targets) {
        if (badges.has(scope)) continue;
        const badge = document.createElement('span');
        badge.dataset.ocUsage = id;
        badge.dataset.markdownCopy = 'exclude';
        badge.className = beside && anchor.className ? anchor.className : 'text-xs text-tertiary';
        badge.textContent = '  ' + t(USAGE_LOADING);
        // 只拦截触屏长按菜单，让原有指针事件继续控制详情浮层。
        badge.addEventListener('contextmenu', event => {
          if (event.pointerType === 'touch' || (!event.pointerType && matchMedia('(pointer: coarse)').matches))
            event.preventDefault();
        });
        badge.addEventListener('pointerenter', () => {
          hoveredBadge = badge;
          schedule();
        });
        badge.addEventListener('pointerleave', () => {
          if (hoveredBadge !== badge) return;
          hoveredBadge = undefined;
          schedule();
        });
        if (beside) anchor.after(badge);
        else anchor.append(badge);
        badges.set(scope, badge);
        observer ??= new IntersectionObserver(trackIntersection);
        observer.observe(badge);
      }
      const pinned = new Set();
      for (const scope of latestReplies(targets)) {
        const badge = badges.get(scope);
        pinned.add(badge);
        // 左侧按钮和时间各自控制透明度，最新回复常显时一起打开。
        const controls = badge.closest(ACTIONS);
        if (controls) pinned.add(controls);
        const { anchor, beside } = targets.get(scope);
        if (!beside) continue;
        pinned.add(anchor);
        const holder = anchor.parentElement;
        if (holder.matches('span') && holder.childElementCount === 2) pinned.add(holder);
      }
      applyForcedVisibility(pinned);
      if (badges.size && !attributes) {
        attributes = new MutationObserver(records => {
          if (records.some(({ target, attributeName }) => attributeName === NEWER_TURNS || target.matches(TURN)
            || [...intersecting].some(badge => target === badge.previousElementSibling
              || (target !== badge && target.contains(badge))))) schedule();
        });
        attributes.observe(document.body, {
          subtree: true, attributes: true,
          attributeFilter: ['class', 'style', 'hidden', 'data-turn-key', 'data-content-search-turn-key', NEWER_TURNS]
        });
      } else if (!badges.size && attributes) {
        attributes.disconnect();
        attributes = undefined;
      }
      if (document.visibilityState === 'hidden' || !intersecting.size) return [];
      const mainThreadId = currentThreadId();
      // 交叉观察覆盖滚动裁切，CSS 检查同时覆盖原生时间栏的 hover 和聚焦显隐。
      const result = [];
      for (const [scope, badge] of badges) {
        if (!intersecting.has(badge)) continue;
        const { id, anchor, beside } = targets.get(scope);
        const hide = beside && !painted(anchor);
        const visibility = hide ? 'hidden' : '';
        if (badge.style.visibility !== visibility) badge.style.visibility = visibility;
        if (!hide && painted(badge)) result.push({ id, badge, threadId: replyThreadId(scope, mainThreadId) });
      }
      return result;
    },
    dispose() {
      observer?.disconnect();
      attributes?.disconnect();
      tooltip.dispose();
      applyForcedVisibility(new Set());
      for (const event of events) document.removeEventListener(event, schedule, true);
      for (const [id, badge] of badges) remove(id, badge);
      style.remove();
    }
  };
}
