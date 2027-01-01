// 复用文件弹窗的主题、分段按钮和页脚，布局规则仅挂在本次选择器的 Shadow DOM 内。
const layout = `
  .shell { max-height:calc(100dvh - 24px) }
  .body { display:flex; flex-direction:column; gap:12px; padding-bottom:16px }
  .picker-tools, .picker-nav, .picker-path, .picker-row, .picker-chips, .picker-hidden {
    display:flex; align-items:center; min-width:0
  }
  .picker-tools { justify-content:space-between; gap:8px; flex-wrap:wrap }
  .picker-tools .segments { margin:0 }
  .picker-hidden { margin:0; gap:6px; cursor:pointer; color:var(--muted); font-size:12px }
  input[type=checkbox] { width:16px; height:16px; margin:0; accent-color:var(--accent); cursor:pointer }
  .picker-box { display:flex; flex-direction:column; min-height:0; border:1px solid var(--border); border-radius:8px }
  .picker-nav { flex:none; gap:2px; padding:5px; border-bottom:1px solid var(--border) }
  .picker-box button, .picker-chips button {
    display:flex; align-items:center; flex:none; justify-content:center; border:0; padding:0 7px; white-space:nowrap
  }
  .picker-box svg, .picker-chips svg { flex:none; color:var(--muted); pointer-events:none }
  .picker-path, .picker-chips { overflow:auto; scrollbar-width:thin; overscroll-behavior:contain }
  /* 滚动区从末端定位，横竖屏切换时当前目录仍在可视范围内。 */
  .picker-path { flex:1; flex-direction:row-reverse; padding-inline:4px; border-left:1px solid var(--border) }
  .picker-trail { display:flex; flex:none; min-width:100%; align-items:center }
  .picker-path button { max-width:min(45vw,280px); color:var(--muted) }
  .picker-path [aria-current] { font-weight:500; color:var(--text) }
  .picker-box span, .picker-chips span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
  .picker-list { height:min(34dvh,290px); overflow:auto; padding:4px; overscroll-behavior:contain; scrollbar-width:thin }
  .picker-row label { flex:none; display:grid; place-items:center; margin:0; cursor:pointer; width:34px; align-self:stretch }
  .picker-row button { flex:1; min-width:0; height:38px; gap:9px; justify-content:flex-start }
  .picker-row span { flex:1; text-align:start }
  .picker-note { display:grid; height:100%; place-items:center; text-align:center; color:var(--muted) }
  footer { align-items:center }
  footer > button { flex:none }
  .picker-chips { flex:1; gap:6px }
  .picker-chips:empty { display:none }
  .picker-chips button { max-width:85%; gap:6px; padding:0 10px; background:var(--subtle) }
  .picker-manual label, .picker-manual p { margin:0 }
  .picker-manual textarea { padding:8px 10px; min-height:72px; max-height:32dvh }
  .body > .error { margin:0 }
  @media (max-width:540px), (pointer:coarse) {
    header { padding:14px 16px 8px }
    .body { padding:4px 16px 14px; gap:10px }
    footer { padding:12px 16px }
    footer button, .picker-nav button, .picker-tools .segments button, .picker-chips button { height:40px }
    .picker-nav button { padding-inline:10px }
    .picker-row label { width:40px }
    .picker-row button { height:46px }
    .picker-tools .segments button { padding-inline:10px }
    .picker-list { height:min(43dvh,360px) }
    .picker-hidden { min-height:36px }
    .picker-manual input[type=text], .picker-manual textarea { font-size:16px }
    input[type=checkbox] { width:18px; height:18px }
  }
  @media (max-width:479px) {
    footer { flex-wrap:wrap }
    .picker-chips { flex:0 0 100% }
  }
  @media (max-height:460px) {
    header, footer { padding-block:6px }
    .body { gap:5px; padding-block:0 6px }
    .picker-nav, .picker-list { padding-block:1px }
    .picker-box { min-height:90px }
    .picker-manual textarea { min-height:48px; height:16dvh }
    .picker-manual .hint { font-size:11px }
  }
`;

const strokes = {
  up: 'M12 20V4m-7 7 7-7 7 7',
  home: 'm3 10 9-7 9 7v10h-6v-7H9v7H3z',
  folder: 'M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  next: 'm9 6 6 6-6 6',
  remove: 'm6 6 12 12M6 18 18 6'
};

export function icon(name, size = 17) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `<path d="${strokes[name]}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`;
  return svg;
}

export function pathButton(name, path, action) {
  const button = document.createElement('button');
  const text = document.createElement('span');
  text.textContent = name;
  button.title = path;
  button.append(text);
  button.onclick = action;
  return button;
}

export function pickerView({ element, container, footer }, multiple) {
  container.style.width = 'min(500px, calc(100vw - 24px))';
  container.style.maxHeight = 'calc(100dvh - 24px)';
  element.innerHTML = `
    <style>${layout}</style>
    <div class="picker-tools">
      <div class="segments">
        <button data-i18n="browser.folders.browse"></button>
        <button data-i18n="browser.folders.input"></button>
      </div>
      <label class="picker-hidden"><input type="checkbox"><span data-i18n="browser.folders.hidden"></span></label>
    </div>
    <div class="picker-box">
      <div class="picker-nav">
        <button data-i18n-aria-label="browser.folders.up" data-i18n-title="browser.folders.up"></button>
        <button data-i18n-aria-label="browser.folders.home" data-i18n-title="browser.folders.home"></button>
        <div class="picker-path"><div class="picker-trail"></div></div>
      </div>
      <div class="picker-list"></div>
    </div>
    <div class="picker-manual" hidden>
      <label><span data-i18n="browser.files.directoryPath"></span>
        ${multiple ? '<textarea></textarea>' : '<input type="text">'}
      </label>
      <p class="hint" data-i18n="${multiple ? 'browser.files.projectDirectories' : 'browser.files.hostDirectoryHint'}"></p>
    </div>`;
  const find = name => element.querySelector('.picker-' + name);
  const [browse, manual, up, home] = element.querySelectorAll('button');
  const field = find('manual').querySelector('input,textarea');
  // 宽屏把已选项放在按钮左侧，窄屏独占一行，避免占用横屏时的目录列表高度。
  const chips = document.createElement('div');
  chips.className = 'picker-chips';
  footer.prepend(chips);
  field.spellcheck = false;
  field.autocapitalize = 'off';
  up.append(icon('up'));
  home.append(icon('home'));
  return { browse, manual, up, home, field, box:find('box'), editor:find('manual'),
    hidden:find('hidden'), path:find('trail'), viewport:find('path'), list:find('list'), chips };
}
