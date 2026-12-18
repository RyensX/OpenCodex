import { locale, onLocaleChange } from '../i18n.mjs';
import { t } from './i18n.mjs';

// 通过菜单与触发按钮的无障碍关联识别账户菜单，旧版可用账户操作识别。
const menuSelector = '[role="menu"],[role="menubar"],[data-radix-menu-content],[data-radix-popper-content-wrapper],.dropdown,.menu,.popover';
const itemSelector = '[role="menuitem"],[role="menuitemradio"],button,a';
const profile = /个人资料菜单|個人資料選單|账户菜单|帳戶選單|(?:profile|account|user) menu/i;
const signOut = /^(?:退出登录|登出|注销|登出帳號|log out|sign out)(?:$|\s|…)/i;
const settings = /^(?:设置|設定|Settings|Preferences)(?:$|\s|…|\.\.\.|⌘|Ctrl)/i;
function matchesLabel(element, pattern) {
  return [element.getAttribute('aria-label'), element.textContent].some(text => pattern.test(text?.trim() || ''));
}

export function accountAnchor(menu, choices) {
  const document = menu.ownerDocument;
  const trigger = document.getElementById(menu.getAttribute('aria-labelledby') || '') ??
    (menu.id && document.querySelector('[aria-controls="' + CSS.escape(menu.id) + '"]'));
  const logout = choices.find(item => matchesLabel(item, signOut));
  const isProfile = trigger && profile.test(trigger.getAttribute('aria-label') || '');
  if (!isProfile && !logout && !menu.querySelector('[data-testid="workspace-switcher-trigger"]')) return;
  return choices.find(item => matchesLabel(item, settings)) ?? logout ?? choices.at(-1);
}

// 完整保留宿主的标签、图标和布局，移除原菜单项的身份和操作绑定。
function cloneLogoutItem(template) {
  const button = template.cloneNode(true);
  for (const node of [button, ...button.querySelectorAll('*')]) {
    for (const name of node.getAttributeNames()) {
      if (/^(?:on.*|id|href|formaction|data-action|data-command|data-testid|aria-labelledby|aria-controls|data-highlighted)$/i.test(name)) {
        node.removeAttribute(name);
      }
    }
  }
  // 只替换文字节点，保留包裹文字的元素及其样式。
  const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    if (!text.data.trim() || text.parentElement.closest('svg,kbd,[aria-hidden="true"]')) continue;
    button._ocLabel ??= text;
    if (signOut.test(text.data.trim())) {
      button._ocLabel = text;
      break;
    }
  }
  button._ocLabel ??= button.appendChild(document.createTextNode(''));
  return button;
}

// 部分账户菜单没有退出登录项，沿用原有布局。
function createDefaultItem(anchor) {
  const button = document.createElement('button');
  button.className = anchor.className;
  button.style.cssText = 'display:flex;align-items:center;gap:8px;width:100%;text-align:start;cursor:pointer';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  for (const [key, value] of Object.entries({
    'aria-hidden': 'true', width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none',
    stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
  })) svg.setAttribute(key, value);
  path.setAttribute('d', 'M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M14 8l4 4-4 4M8 12h10');
  svg.append(path);
  button._ocLabel = document.createElement('span');
  button.append(svg, button._ocLabel);
  return button;
}

// 只退出 OpenCodex 的网页认证，保留桌面账户登录状态。
export function installAuthMenu() {
  const selector='[data-oc-auth-logout]',items=new Set();let busy=false,disposed=false,scheduled=false,errorBox,errorDetail;
  const menuOf = element => element.closest(menuSelector);
  function refreshItem(item) {
    item.lang = locale();
    item.setAttribute('aria-label', t('browser.auth.signOut'));
    item.title = t('browser.auth.signOutTitle');
    item._ocLabel.textContent = t(busy ? 'browser.auth.signingOut' : 'browser.auth.signOut');
    if (busy) item.setAttribute('aria-disabled', 'true');
    else item.removeAttribute('aria-disabled');
  }
  function refreshError() {
    if (!errorBox) return;
    errorBox.lang = locale();
    errorBox.textContent = t('browser.auth.signOutFailed', { error: errorDetail });
  }
  const removeLanguageListener = onLocaleChange(() => {
    for (const item of items) refreshItem(item);
    refreshError();
  });
  function scan(){
    scheduled=false;if(disposed)return;
    for(const item of items)if(!item.isConnected)items.delete(item);
    for (const menu of document.querySelectorAll(menuSelector)) {
      if (menu.querySelector(selector) || menu.getAttribute('data-state') === 'closed') continue;
      const choices = [...menu.querySelectorAll(itemSelector)].filter(item =>
        menuOf(item) === menu && item.getAttribute('aria-disabled') !== 'true' && !item.disabled);
      const anchor = accountAnchor(menu, choices);
      if (!anchor) continue;
      // 样式来自退出登录项，插入位置仍由原账户菜单锚点决定。
      const template = choices.find(item => matchesLabel(item, signOut));
      const button = template ? cloneLogoutItem(template) : createDefaultItem(anchor);
      if (button.tagName === 'BUTTON') button.type = 'button';
      button.dataset.ocAuthLogout='';button.setAttribute('role','menuitem');button.tabIndex=0;
      refreshItem(button);
      for(const event of ['pointerenter','focus'])button.addEventListener(event,()=>button.setAttribute('data-highlighted',''));
      for(const event of ['pointerleave','blur'])button.addEventListener(event,()=>button.removeAttribute('data-highlighted'));
      anchor.after(button);items.add(button);
    }
  }
  const schedule=()=>{if(!scheduled&&!disposed){scheduled=true;queueMicrotask(scan);}};
  function showError(message){
    if(!errorBox){errorBox=document.createElement('div');errorBox.setAttribute('role','alert');errorBox.style.cssText='position:fixed;z-index:2147483647;bottom:24px;left:24px;max-width:480px;padding:14px 18px;border-radius:12px;background:#32202a;color:white;font:14px system-ui';document.body.append(errorBox);}
    errorDetail = message;
    refreshError();
  }
  async function logout(){
    if(busy)return;busy=true;errorBox?.remove();errorBox=null;
    for (const item of items) refreshItem(item);
    try{
      const response=await fetch('/oc/logout',{method:'POST',credentials:'same-origin',cache:'no-store'});
      if(!response.ok && response.status!==401)throw Error(`HTTP ${response.status}`);
      // 401 表示访问会话已失效，同样返回 OpenCodex 密码页。
      location.replace('/');
    }catch(error){busy=false;for(const item of items)refreshItem(item);showError(error.message);}
  }
  const stop=event=>{event.preventDefault();event.stopImmediatePropagation();};
  function handle(event){
    const item=event.target.closest?.(selector);
    if(item){
      if(event.type==='pointerdown'){stop(event);item.focus();return;}
      if(event.type==='click' || (event.type==='keydown'&&['Enter',' '].includes(event.key))){stop(event);void logout();return;}
      if(event.type==='keydown'&&['ArrowUp','ArrowDown','Home','End'].includes(event.key)){
        const choices=[...menuOf(item).querySelectorAll('[role="menuitem"],button,a')].filter(node=>node.getClientRects().length&&node.getAttribute('aria-disabled')!=='true'&&!node.disabled);
        const index=choices.indexOf(item),next=event.key==='Home'?0:event.key==='End'?choices.length-1:(index+(event.key==='ArrowDown'?1:-1)+choices.length)%choices.length;
        stop(event);choices[next]?.focus();
      }
    }else if(event.type==='keydown'&&['ArrowDown','ArrowUp'].includes(event.key)){
      const current = event.target.closest?.(itemSelector);
      const next = event.key === 'ArrowDown' ? current?.nextElementSibling : current?.previousElementSibling;
      if (next?.matches(selector)) { stop(event); next.focus(); }
    }
  }
  const observer=new MutationObserver(schedule);
  observer.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','aria-hidden','data-state','aria-expanded','aria-labelledby','aria-controls','role']});
  for(const type of ['pointerdown','click','keydown'])document.addEventListener(type,handle,true);
  schedule();
  return ()=>{disposed=true;observer.disconnect();removeLanguageListener();for(const type of ['pointerdown','click','keydown'])document.removeEventListener(type,handle,true);for(const item of items)item.remove();items.clear();errorBox?.remove();};
}
