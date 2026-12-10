import { t } from './i18n.mjs';
// Auto 作为原生模型菜单的一项；增强状态不写入官方模型缓存，卸载即可恢复原显示。
export function modelMenu(selectAuto,selectManual){
  // 样式来源与键盘导航都只使用可选的原生模型项。
  const selectableModel='[role=menuitemradio]:not([data-oc-auto-option],[disabled],[aria-disabled="true"],[data-disabled])';
  const labels=new Map(),style=document.createElement('style');style.dataset.opencodex='model-menu';
  // 滑块标题的内容容器承载原生 hover 和箭头，仅替换其中的模型名称。
  style.textContent='[data-oc-model-active]{position:relative}[data-oc-model-active]> *{display:none!important}[data-oc-model-active]::after{content:"Auto";display:block}[data-oc-model-menu][data-oc-auto-selected="true"] [data-model-selected="true"] svg{visibility:hidden}';
  // Auto 在发送时决定推理强度；隐藏标题中的强度和标题行后面的滑块区。
  const autoMenu = '[data-oc-model-menu][data-oc-auto-selected="true"]';
  // 标题恢复单行排列；列表和滑块面板均由本机切换，不能按相邻面板统一隐藏。
  style.textContent += `
    /* 本机通过 ResizeObserver 测量两页，列表页必须一直参与布局。 */
    ${autoMenu} [data-model-picker-view="simple"] [class*="SliderMotion-"] { display: none !important; }
    ${autoMenu} [data-model-picker-view-toggle] :has(> [data-oc-model-active]) {
      display: flex !important; align-items: center; justify-content: center;
    }
    ${autoMenu} [data-model-picker-view-toggle] [data-oc-model-active] {
      font: inherit; color: inherit;
    }
    ${autoMenu} [data-model-picker-view-toggle] [data-effort-only]:not([data-oc-model-active]),
    ${autoMenu} [data-active]:has(> [data-model-picker-power-slider], > [data-reasoning-slider]),
    ${autoMenu} [data-model-picker-power-slider],
    ${autoMenu} [data-reasoning-slider] { display: none !important; }
  `;
  document.documentElement.append(style);
  const restore=element=>{if(!labels.has(element))return;const value=labels.get(element);value===null?element.removeAttribute('aria-label'):element.setAttribute('aria-label',value);element.removeAttribute('data-oc-model-active');labels.delete(element);};
  const mark=(element,active)=>{if(active){if(!labels.has(element))labels.set(element,element.getAttribute('aria-label'));element.dataset.ocModelActive='';element.setAttribute('aria-label',t('enhancements.smartRouting.model.autoLabel'));}else restore(element);};
  const manual=event=>{const item=event.target.closest?.('[role=menuitemradio]');if(item?.closest('[data-oc-model-menu]')&&!item.hasAttribute('data-oc-auto-option'))selectManual();};
  const keyboard=event=>{
    const current=event.target.closest?.('[role=menuitemradio]'),menu=current?.closest('[data-oc-model-menu]');if(!menu)return;
    const auto=menu.querySelector('[data-oc-auto-option]'),items=[...menu.querySelectorAll(selectableModel)];
    let target;
    if(event.key==='Home')target=auto;
    else if(event.key==='ArrowUp'&&current===items[0])target=auto;
    else if(event.key==='ArrowDown'&&current===items.at(-1))target=auto;
    else if(current===auto&&event.key==='ArrowDown')target=items[0];
    else if(current===auto&&event.key==='ArrowUp')target=items.at(-1);
    if(target){event.preventDefault();event.stopPropagation();target.focus();}
  };
  document.addEventListener('click',manual,true);document.addEventListener('keydown',keyboard,true);
  return {
    render(enabled,active){
      const trigger=[...document.querySelectorAll('[data-composer-navigation-target="reasoning"],[data-composer-navigation-target="model"]')].find(element=>element.getBoundingClientRect().width>0);
      for(const element of labels.keys())if(!element.isConnected||!enabled||(element!==trigger&&!element.closest('[role=menu][data-state=open]')))restore(element);
      if(!enabled){document.querySelectorAll('[data-oc-auto-selected]').forEach(element=>delete element.dataset.ocAutoSelected);document.querySelectorAll('[data-oc-auto-option]').forEach(element=>element.remove());return;}
      if(!trigger)return;mark(trigger,active);
      const menu=[...document.querySelectorAll('[role=menu]')].find(element=>element.getAttribute('aria-labelledby')===trigger.id&&element.getBoundingClientRect().width>0);
      if(!menu)return;menu.dataset.ocModelMenu='';menu.dataset.ocAutoSelected=String(active);
      const headingLabel=menu.querySelector('[data-model-picker-view-toggle] [data-model-selection-label]');
      if(headingLabel)mark(headingLabel,active);
      let item=menu.querySelector('[data-oc-auto-option]');
      // 不从受限模型复制样式：禁用项没有原生的悬停和焦点高亮类。
      const sample=menu.querySelector(selectableModel);
      if(!item&&sample){
        item=document.createElement(sample.localName);
        if(item.localName==='button')item.type='button';
        item.dataset.ocAutoOption='';item.setAttribute('role','menuitemradio');item.tabIndex=0;
        const row=document.createElement('div');row.className=sample.firstElementChild?.className||'';row.dataset.menuRowContent='true';
        const text=document.createElement('span');text.textContent='Auto';text.style.cssText='flex:1;min-width:0';const check=document.createElement('span');check.dataset.ocAutoCheck='';const icon=menu.querySelector('[data-model-selected="true"] svg');if(icon)check.append(icon.cloneNode(true));else check.textContent='✓';check.setAttribute('aria-hidden','true');row.append(text,check);item.append(row);
        const choose=event=>{event.preventDefault();event.stopPropagation();selectAuto();trigger.click();trigger.focus();};
        item.onpointerenter=item.onfocus=()=>{item.dataset.highlighted='';};item.onpointerleave=item.onblur=()=>{delete item.dataset.highlighted;};
        item.onclick=choose;item.onkeydown=event=>{if(['Enter',' '].includes(event.key))choose(event);};sample.before(item);
      }
      if(item){
        // 菜单可能复用节点；列表更新时同步当前可选项的原生样式。
        if(sample && item.className!==sample.className)item.className=sample.className;
        item.setAttribute('aria-checked',String(active));item.querySelector('[data-oc-auto-check]').style.visibility=active?'visible':'hidden';
      }
    },
    dispose(){document.removeEventListener('click',manual,true);document.removeEventListener('keydown',keyboard,true);for(const element of [...labels.keys()])restore(element);document.querySelectorAll('[data-oc-auto-option]').forEach(element=>element.remove());document.querySelectorAll('[data-oc-model-menu]').forEach(element=>{delete element.dataset.ocModelMenu;delete element.dataset.ocAutoSelected;});style.remove();}
  };
}
