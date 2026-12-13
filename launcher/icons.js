// 使用统一的 24px 画布与 1.6px 线宽，避免字体符号在系统之间外观不一致。
const paths = {
  save: 'M4 3h13l4 4v14H3V3z M7 3v6h10V3 M7 21v-8h10v8',
  instances: 'M3 4h7v6H3z M14 4h7v6h-7z M3 14h7v6H3z M14 14h7v6h-7z',
  sparkles: 'm12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z',
  shield: 'M12 3 4 6v6c0 4 4 7 8 9 4-2 8-5 8-9V6z M8.5 12l2.5 2.5 4.5-5',
  logs: 'M5 3h14v18H5z M8 7h8 M8 11h8 M8 15h5',
  settings: 'M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z M15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0',
  chevron: 'm14 6-6 6 6 6 M20 6l-6 6 6 6',
  plus: 'M12 5v14 M5 12h14', search: 'M10.5 3a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15 M16 16l5 5',
  sun: 'M16 12a4 4 0 1 0-8 0 4 4 0 0 0 8 0 M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1.5 1.5 M17.5 17.5 19 19 M5 19l1.5-1.5 M17.5 6.5 19 5',
  moon: 'M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14z',
  monitor: 'M3 4h18v13H3z M12 17v4 M8 21h8',
  account: 'M16 7a4 4 0 1 0-8 0 4 4 0 0 0 8 0 M5 21v-2a7 7 0 0 1 14 0v2',
  play: 'm8 5 11 7-11 7z', link: 'm9 15 6-6 M7 14l-2 2a3 3 0 0 0 4 4l4-4 M11 8l4-4a3 3 0 0 1 4 4l-2 2',
  edit: 'm15 4 5 5 M4 20l1-6L16 3l5 5L10 19z', more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  qr: 'M3 3h6v6H3z M15 3h6v6h-6z M3 15h6v6H3z M15 15h2v2h-2z M21 15v2 M15 21h2 M21 20v1',
  close: 'm6 6 12 12 M6 18 18 6', copy: 'M8 8h12v13H8z M16 8V3H3v13h5',
  external: 'M14 3h7v7 M21 3 11 13 M10 5H4v15h15v-6', stop: 'M6 6h12v12H6z',
  check: 'm5 12 4 4L19 6', folder: 'M3 7V4h6l2 3h10v13H3z', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12 M15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0',
  arrow: 'M5 12h14 m-5-5 5 5-5 5', trash: 'M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7',
};
export function icon(name, size = 18) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({ viewBox:'0 0 24 24', width:size, height:size, fill:'none', stroke:'currentColor', 'stroke-width':name==='more'?3:1.6, 'stroke-linecap':'round', 'stroke-linejoin':'round', 'aria-hidden':'true' })) svg.setAttribute(key, value);
  const path = document.createElementNS(svg.namespaceURI, 'path'); path.setAttribute('d', paths[name] || paths.instances); svg.append(path); return svg;
}
export function decorateIcons(root = document) { for (const node of root.querySelectorAll('[data-icon]')) node.replaceChildren(icon(node.dataset.icon)); }
