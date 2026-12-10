import { modelMenu } from './model-menu.mjs';
import { icon } from '../../../launcher/icons.js';
import { replyActions, TURN, turnScope } from '../shared/reply-actions.mjs';
import { detailTooltip, detailTooltipCss } from '../shared/detail-tooltip.mjs';
import { t } from './i18n.mjs';

// 优先匹配音频操作标记，旧版客户端从按钮的无障碍名称识别。
function audioAnchor(row) {
  const buttons = [...row.querySelectorAll('button:not([data-oc-route])')];
  return buttons.find(button => button.matches('[data-app-action-read-aloud],[data-testid*="read-aloud"],[data-testid*="audio"]'))
    ?? buttons.find(button => /read aloud|listen|audio|朗读|朗讀|音频|音訊|播放/i.test(
      [button.getAttribute('aria-label'), button.title, button.textContent].join(' ')
    ))
    ?? buttons.at(-1);
}

// 仅展示时追加标记，提交给模型的强度始终保留实际值。
function effortLabel(record) {
  return record.autoEffort ? `${record.effort} (${t('enhancements.smartRouting.effort.auto')})` : record.effort;
}

function tierName(record) {
  return record.tier ? t('enhancements.smartRouting.tier.' + record.tier) : t('common.unknown');
}

// 生成时操作栏可能尚未挂载，沿用轮次容器，在内容末尾展示调度结果。
function renderProgress(records, retained) {
  const targets = new Map();
  for (const node of document.querySelectorAll(TURN)) {
    const { id, scope } = turnScope(node);
    if (records.has(id)) targets.set(id, scope);
  }
  for (const [id, scope] of targets) {
    let label = scope.querySelector(':scope > [data-oc-route-progress]');
    if (!label) {
      label = document.createElement('div');
      label.dataset.ocRouteProgress = '';
      label.dataset.markdownCopy = 'exclude';
      // 与每轮 Token 详情共用原生字号，星光图标随文字同比缩放。
      label.className = 'text-xs';
      label.style.cssText = 'display:flex;align-items:center;gap:4px;color:var(--color-token-text-tertiary,#777);padding:5px 0';
      const glyph = icon('sparkles', '1em');
      glyph.style.flexShrink = '0';
      label.append(glyph, document.createElement('span'));
    }
    const record = records.get(id);
    const text = t('enhancements.smartRouting.route.generating', {
      model: record.model, effort: effortLabel(record), tier: tierName(record)
    });
    const caption = label.lastElementChild;
    if (caption.textContent !== text) caption.textContent = text;
    if (scope.lastElementChild !== label) scope.append(label);
    retained.add(label);
  }
}

function showDetails(tooltip, button, record) {
  const rows = [
    [t('enhancements.smartRouting.route.tier'), tierName(record)],
    [t('enhancements.smartRouting.settings.model'), record.model],
    [t('enhancements.smartRouting.settings.effort'), effortLabel(record)]
  ];
  if (record.source === 'fallback') rows.push([t('enhancements.smartRouting.route.fallback'), '']);
  tooltip.render(button, rows, t('enhancements.smartRouting.title'));
}

// DOM 与菜单适配集中于视图，提交管线通过生命周期方法调用。
export function routingView(router, schedule) {
  const menu = modelMenu(
    () => {
      router.defaultAuto = true;
      router.save();
      schedule();
    },
    () => {
      router.defaultAuto = false;
      router.threads.clear();
      router.save();
      schedule();
    }
  );
  const tooltip = detailTooltip('route');
  const style = document.createElement('style');
  // 标题与首行字段之间保留一行空白，仅作用于调度详情。
  style.textContent = detailTooltipCss('route') + `
    [data-oc-route-tooltip] > strong { display: block; margin-bottom: 1.5em; }`;
  const dismiss = event => {
    if (tooltip.anchor && !tooltip.anchor.contains(event.target)) tooltip.dispose();
  };

  return {
    render(settings, routes, activeTurns) {
      menu.render(settings.enhancements.smartRouting, router.defaultAuto);
      const retained = new Set();
      if (settings.enhancements.smartRouting && settings.classification?.showRoute && routes.size) {
        const records = new Map();
        const generating = new Map();
        for (const record of routes.values()) {
          const id = record.turnId.toLowerCase();
          records.set(id, record);
          if (activeTurns.get(record.threadId) === record.turnId) generating.set(id, record);
        }
        if (generating.size) renderProgress(generating, retained);
        for (const { row, id } of replyActions()) {
          const record = records.get(id);
          if (!record) continue;
          const anchor = audioAnchor(row);
          if (!anchor) continue;
          if (!style.isConnected) {
            document.head.append(style);
            document.addEventListener('click', dismiss, true);
          }
          let button = row.querySelector('[data-oc-route]');
          if (!button) {
            // 只借用原生按钮的外观，避免复制音频操作的事件和状态。
            button = document.createElement('button');
            button.type = 'button';
            const glyph = icon('sparkles');
            glyph.setAttribute('class', anchor.querySelector('svg')?.getAttribute('class') ?? '');
            button.append(glyph);
          }
          if (button.dataset.ocRoute !== id) {
            // 虚拟列表复用操作栏时，关闭上一轮的详情。
            if (tooltip.anchor === button) tooltip.dispose();
            button.dataset.ocRoute = id;
          }
          if (button.className !== anchor.className) button.className = anchor.className;
          button.setAttribute('aria-label', t('enhancements.smartRouting.title'));
          button.onclick = () => {
            if (tooltip.anchor === button) tooltip.dispose();
            else showDetails(tooltip, button, record);
          };
          if (anchor.nextElementSibling !== button) anchor.after(button);
          if (tooltip.anchor === button) showDetails(tooltip, button, record);
          retained.add(button);
        }
      }
      if (tooltip.anchor && !retained.has(tooltip.anchor)) tooltip.dispose();
      for (const node of document.querySelectorAll('[data-oc-route],[data-oc-route-progress]')) {
        if (!retained.has(node)) node.remove();
      }
    },
    stop() {
      menu.dispose();
    },
    clear() {
      tooltip.dispose();
      document.removeEventListener('click', dismiss, true);
      style.remove();
      document.querySelectorAll('[data-oc-route],[data-oc-route-progress],[data-oc-auto]').forEach((item) => item.remove());
    }
  };
}
