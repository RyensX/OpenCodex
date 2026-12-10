const CENTER = '[data-transition-phase] svg[data-no-autosize][viewBox="0 0 28 28"]';
const DIAMOND = 'g[transform="translate(8 8)"]';
const LABEL = 'text[data-oc-quota-percent]';
const ARC = 'svg[data-no-autosize][viewBox="2.5 2.5 27 27"] path[pathLength="100"]';
const TONE = 'data-oc-quota-tone';
const SVG = 'http://www.w3.org/2000/svg';
const CSS = `
  ${CENTER}:has(> ${LABEL}) > ${DIAMOND} { visibility: hidden; }
  [${TONE}="green"] { --oc-quota-color: light-dark(#15733f, #6ddd9d); }
  [${TONE}="orange"] { --oc-quota-color: light-dark(#a14607, #ffac73); }
  [${TONE}="red"] { --oc-quota-color: light-dark(#ba2c35, #ff858a); }
  ${ARC}[${TONE}] { stroke: var(--oc-quota-color); }
  ${LABEL} {
    fill: var(--oc-quota-color);
    font-size: 10.5px;
    font-weight: 600;
    pointer-events: none;
  }
`;
let measuringContext;

function includedQuota(children) {
  for (const child of Array.isArray(children) ? children : [children]) {
    const props = child?.props;
    if (props?.source?.kind === 'included') return props.remaining;
    if (props?.children == null) continue;
    const remaining = includedQuota(props.children);
    if (remaining) return remaining;
  }
}

function remainingWindows(button) {
  if (!button) return [];
  // 按钮的已提交属性携带两个额度窗口的数值，悬停提示与圆环共用这份数据。
  const key = Object.keys(button).find(name => name.startsWith('__reactProps$'));
  const remaining = includedQuota(button[key]?.children);
  return [remaining?.fiveHour, remaining?.weekly].filter(Number.isFinite).map(Math.round);
}

function colorize(element, percent) {
  const tone = percent >= 50 ? 'green' : percent > 20 ? 'orange' : 'red';
  if (element.getAttribute(TONE) !== tone) element.setAttribute(TONE, tone);
}

function alignLabel(label, value) {
  measuringContext ??= document.createElement('canvas').getContext('2d');
  const { fontWeight, fontSize, fontFamily } = getComputedStyle(label);
  measuringContext.font = `${fontWeight} ${fontSize} ${fontFamily}`;
  measuringContext.textAlign = 'center';
  const ink = measuringContext.measureText(value);
  const width = value.length === 3 ? 15 : ink.width;

  // 三位数横向收窄，按实际笔画边界把数字移到 SVG 的中心点。
  if (value.length === 3) label.setAttribute('textLength', String(width));
  else label.removeAttribute('textLength');
  const x = 14 + (ink.actualBoundingBoxLeft - ink.actualBoundingBoxRight) * (width / ink.width) / 2;
  const y = 14 + (ink.actualBoundingBoxAscent - ink.actualBoundingBoxDescent) / 2;
  label.setAttribute('x', String(x));
  label.setAttribute('y', String(y));
}

function renderMeter(center) {
  const windows = center.querySelector(`:scope > ${DIAMOND}`)
    ? remainingWindows(center.closest('button'))
    : [];
  const arcs = center.closest('[data-reduced-motion]')?.querySelectorAll(ARC) ?? [];
  // 原生进度弧依次对应 5 小时和周额度，只有一个窗口时原生界面使用第一段弧。
  for (const [index, arc] of arcs.entries()) {
    if (index < windows.length) colorize(arc, windows[index]);
    else arc.removeAttribute(TONE);
  }
  let label = center.querySelector(`:scope > ${LABEL}`);
  if (windows.length === 0) {
    label?.remove();
    return;
  }
  const percent = Math.min(...windows);
  const value = String(percent);
  if (label?.textContent === value) return;
  if (!label) {
    label = document.createElementNS(SVG, 'text');
    label.setAttribute('data-oc-quota-percent', '');
    label.setAttribute('text-anchor', 'middle');
    label.setAttribute('dominant-baseline', 'alphabetic');
    label.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    center.append(label);
  }
  alignLabel(label, value);
  colorize(label, percent);
  label.textContent = value;
}

export function quotaDisplay(initial, { schedule }) {
  let enabled = initial.enhancements.quotaDisplay !== false;
  const style = document.createElement('style');
  style.dataset.ocFeature = 'quota-display';
  style.textContent = CSS;
  const observer = new MutationObserver(records => {
    if (records.some(({ target }) => target.matches('button') && target.querySelector(CENTER))) {
      schedule();
    }
  });

  function mount() {
    document.head.append(style);
    // 原生按钮刷新额度时可以只更新无障碍描述，复用公共渲染调度刷新文字。
    observer.observe(document.body, { subtree: true, attributeFilter: ['aria-description'] });
    schedule();
  }

  function clear() {
    observer.disconnect();
    style.remove();
    for (const label of document.querySelectorAll(LABEL)) label.remove();
    for (const arc of document.querySelectorAll(`${ARC}[${TONE}]`)) arc.removeAttribute(TONE);
  }

  return {
    start() {
      if (enabled) mount();
    },
    update(settings) {
      const next = settings.enhancements.quotaDisplay !== false;
      if (enabled === next) return;
      enabled = next;
      if (!enabled) clear();
      else if (document.body) mount();
    },
    render() {
      if (!enabled) return;
      for (const center of document.querySelectorAll(CENTER)) renderMeter(center);
    },
    dispose: clear
  };
}
