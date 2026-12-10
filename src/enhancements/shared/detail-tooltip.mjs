import { locale } from '../../i18n.mjs';

export const detailTooltipCss = (name) => `
  [data-oc-${name}-tooltip] {
    --oc-usage-label-width: 6em;
    position: fixed;
    z-index: 1000;
    pointer-events: none;
    box-sizing: border-box;
    width: max-content;
    max-inline-size: min(26rem, calc(100vw - 16px));
    padding: 7px 10px;
    border: 1px solid var(--color-token-border-default, #8886);
    border-radius: 6px;
    background: var(--color-token-bg-primary, Canvas);
    color: var(--color-token-text-primary, CanvasText);
    box-shadow: 0 3px 12px #0002;
    font-size: 12px;
    line-height: 1.5;
  }
  [data-oc-${name}-tooltip] div {
    padding-inline-start: var(--oc-usage-label-width);
    text-indent: calc(-1 * var(--oc-usage-label-width));
    white-space: normal;
    overflow-wrap: anywhere;
  }
  [data-oc-${name}-tooltip] span {
    display: inline-block;
    inline-size: var(--oc-usage-label-width);
    text-indent: 0;
    white-space: nowrap;
  }
  [data-oc-${name}-tooltip]:lang(en) {
    --oc-usage-label-width: 8.5em;
  }`;

export function detailTooltip(name) {
  let panel, anchor, rendered;
  const gap = 8;
  const position = () => {
    const target = anchor.getBoundingClientRect();
    const { width, height } = panel.getBoundingClientRect();
    const left = Math.max(gap, Math.min(target.left, window.innerWidth - width - gap));
    const above = target.top - height - gap;
    const top = above >= gap ? above
      : Math.max(gap, Math.min(target.bottom + gap, window.innerHeight - height - gap));
    panel.style.left = left + 'px';
    panel.style.top = top + 'px';
  };
  const hide = () => {
    if (!panel) return;
    document.removeEventListener('scroll', hide, true);
    window.removeEventListener('resize', position);
    anchor.removeAttribute('aria-describedby');
    panel.remove();
    panel = anchor = rendered = undefined;
  };

  return {
    get anchor() { return anchor; },
    render(target, rows, title) {
      if (!target) {
        hide();
        return;
      }
      if (!panel) {
        // 提示挂在页面上，避免被会话滚动容器裁切。
        panel = document.createElement('div');
        panel.id = `oc-${name}-tooltip`;
        panel.setAttribute(`data-oc-${name}-tooltip`, '');
        panel.setAttribute('role', 'tooltip');
        document.body.append(panel);
        document.addEventListener('scroll', hide, true);
        window.addEventListener('resize', position);
      }
      if (anchor !== target) {
        anchor?.removeAttribute('aria-describedby');
        anchor = target;
        anchor.setAttribute('aria-describedby', panel.id);
      }
      panel.lang = locale();
      const content = JSON.stringify([title, rows]);
      if (content !== rendered) {
        // 字段值保持为一个文本节点，自动换行由悬挂缩进对齐。
        panel.replaceChildren(...rows.map(([name, value]) => {
          const row = document.createElement('div');
          const label = document.createElement('span');
          label.textContent = name;
          row.append(label, value);
          return row;
        }));
        if (title) {
          const heading = document.createElement('strong');
          heading.textContent = title;
          panel.prepend(heading);
        }
        rendered = content;
      }
      position();
    },
    dispose: hide
  };
}
