import './disposable-stack.mjs';

// Linux preload 会直接读取 process.env.XDG_SESSION_TYPE。网页没有本地桌面会话，
// 只提供空对象，避免将宿主环境变量传给浏览器。
if (globalThis.__ocProcess?.platform === 'linux') globalThis.__ocProcess.env ??= Object.create(null);

// 本机前端使用较新的 DOM 移动接口；旧 WebKit 回退时保留输入焦点与选区。
for(const prototype of [Element.prototype,DocumentFragment.prototype]){
  if(typeof prototype.moveBefore==='function')continue;
  Object.defineProperty(prototype,'moveBefore',{configurable:true,writable:true,value(node,reference){
    const active=document.activeElement,restoreFocus=node.contains(active);
    const selection=document.getSelection(),restoreSelection=selection?.anchorNode&&node.contains(selection.anchorNode);
    const range=restoreSelection?{anchor:selection.anchorNode,anchorOffset:selection.anchorOffset,focus:selection.focusNode,focusOffset:selection.focusOffset}:null;
    const input=restoreFocus&&typeof active.selectionStart==='number'?{start:active.selectionStart,end:active.selectionEnd,direction:active.selectionDirection}:null;
    this.insertBefore(node,reference);
    if(restoreFocus&&active.isConnected){active.focus({preventScroll:true});if(input)active.setSelectionRange(input.start,input.end,input.direction);}
    if(range?.anchor.isConnected&&range.focus?.isConnected)selection.setBaseAndExtent(range.anchor,range.anchorOffset,range.focus,range.focusOffset);
  }});
}
