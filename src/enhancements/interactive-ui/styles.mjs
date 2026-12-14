// 片段在隔离页中运行，按宿主主题提供常用控件样式。
export default `
:root {
  color-scheme: light dark;
  --font-size-base: 14px;
  --background: Canvas;
  --foreground: CanvasText;
  --primary: CanvasText;
  --primary-foreground: Canvas;
  --muted-foreground: GrayText;
  --border: color-mix(in srgb, CanvasText 18%, transparent);
  --muted: color-mix(in srgb, CanvasText 7%, Canvas);
  /* 图表和悬浮提示沿用隔离页的明暗主题。 */
  --card: var(--background);
  --font-sans: system-ui, sans-serif;
  --red: light-dark(#c53737, #ff8585);
  --green: light-dark(#147b50, #5ed6a0);
  --viz-series-1: light-dark(#246bce, #80b7ff);
  --viz-series-2: light-dark(#b75716, #ffac72);
  --viz-series-3: var(--green);
  --viz-series-4: light-dark(#8052bf, #c7a2ff);
  --viz-series-5: var(--red);
  --viz-series-6: light-dark(#137788, #67cedf);
  --chart-1: var(--viz-series-1);
}
* { box-sizing: border-box }
body { margin: 0; color: var(--foreground); font: 14px/1.5 system-ui, sans-serif; accent-color: var(--viz-series-1) }
main { display: flow-root; padding: 6px 0 }
.viz-row, .viz-controls, .form-check { display: flex; flex-wrap: wrap; align-items: center; gap: 10px }
.viz-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr)); gap: 12px }
.card { border: 1px solid var(--border); border-radius: 14px; padding: 14px }
button, input, select { font: inherit }
button, summary, .form-check { cursor: pointer }
.btn { background: var(--muted); color: inherit; border: 0; border-radius: 20px; padding: 9px 16px }
.btn-primary { background: var(--primary); color: var(--primary-foreground) }
.form-range { display: block; width: 100%; height: 36px; margin: 0 }
.form-check-input { width: 20px; height: 20px }
.progress { height: 6px; border-radius: 4px; background: var(--muted); overflow: hidden }
.progress-bar { height: 100%; background: var(--viz-series-1) }
.tabular-nums { font-variant-numeric: tabular-nums }
summary { padding: 8px 0; font-weight: 500 }
`;
