import { icon } from './icons.js';
import { busy } from './state.js';

// 共用元素构造，按钮禁用状态读取当前操作状态。
export const $ = (id) => document.getElementById(id);
export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
export function button(text, handler, symbol, className = 'button secondary compact') {
  const node = element('button', className);
  node.type = 'button';
  node.disabled = busy;
  if (symbol) node.append(icon(symbol, 16));
  if (text) node.append(element('span', '', text));
  node.onclick = handler;
  return node;
}
export function duration(seconds) {
  const value = Math.max(0, Math.floor(seconds || 0));
  return [Math.floor(value / 3600), Math.floor((value % 3600) / 60), value % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}
