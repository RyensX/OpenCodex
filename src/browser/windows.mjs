import { projectPicker } from './project-picker.mjs';
import { windowUrl } from './routes.mjs';
import { appendDownloadDetails } from './download-details.mjs';
import { locale, onLocaleChange } from '../i18n.mjs';
import { localize, setMessage, t } from './i18n.mjs';

export function windowActions(getClient, emit, browseDirectory) {
  const dialogs = new Set(); let dragEvent, prepared, ended = false;
  const removeLanguageListener = onLocaleChange(() => {
    for (const record of dialogs) record.refreshLanguage();
  });
  const api = async (name, body) => {
    const response = await fetch('/oc/files/' + name + '?client=' + getClient(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await response.json(); if (!response.ok) throw Error(result.error); return result;
  };
  const upload = async file => {
    const response = await fetch('/oc/files/upload?client=' + getClient() + '&name=' + encodeURIComponent(file.name), { method: 'POST', body: file });
    const result = await response.json(); if (!response.ok) throw Error(result.error); return result;
  };
  function dialog(title, build, cancelled) {
    if (ended) return Promise.reject(Error(t('browser.connection.sessionDisconnected')));
    return new Promise((resolve, reject) => {
      // 使用 Shadow DOM 隔离本机页面样式，原生 dialog 保证视口居中及模态焦点。
      const element=document.createElement('dialog');
      element.style.cssText='position:fixed;inset:0;margin:auto;padding:0;border:0;border-radius:12px;width:min(500px,calc(100vw - 40px));max-width:none;max-height:calc(100dvh - 40px);overflow:hidden;background:transparent;pointer-events:auto';
      const host=document.createElement('div');element.append(host);
      const shadow=host.attachShadow({mode:'open'});
      shadow.innerHTML=`<style>
        :host{--bg:#fff;--text:#202123;--muted:#858792;--border:#e7e8eb;--subtle:#f5f6f7;--accent:#10a37f;--danger:#b42318;color-scheme:light}
        @media(prefers-color-scheme:dark){:host{--bg:#222428;--text:#e8e9ed;--muted:#a0a3ae;--border:#34363e;--subtle:#292b30;--danger:#ffb4ab;color-scheme:dark}}
        *{box-sizing:border-box}.shell{display:flex;flex-direction:column;max-height:calc(100dvh - 40px);background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:12px;font:13px/1.6 -apple-system,BlinkMacSystemFont,system-ui;box-shadow:0 20px 60px #0003}
        header{display:flex;align-items:center;justify-content:space-between;padding:20px 24px 16px;flex-shrink:0}h2{font-size:16px;margin:0;font-weight:600}.body{padding:4px 24px 22px;overflow:auto;min-height:0;scrollbar-width:thin}footer{display:flex;justify-content:flex-end;gap:8px;padding:14px 24px;border-top:1px solid var(--border);flex-shrink:0}button{font:inherit;cursor:pointer;height:32px;border:1px solid var(--border);border-radius:6px;padding:0 13px;background:var(--bg);color:var(--text)}button:hover{background:var(--subtle)}button:disabled{opacity:.5;cursor:default}.primary{background:var(--accent);color:#fff;border-color:var(--accent)}.primary:hover{background:#1a7f64}.icon{border:0;padding:0;width:28px;font-size:20px;color:var(--muted)}label{display:block;margin-top:12px}input[type=text],textarea{display:block;width:100%;height:36px;margin:7px 0;padding:0 10px;border:1px solid var(--border);border-radius:6px;background:var(--bg);color:var(--text);font:inherit}textarea{height:92px;resize:vertical}input:focus,textarea:focus{outline:2px solid #10a37f40;outline-offset:1px}p{margin:8px 0}.hint{font-size:12px;color:var(--muted)}.error{color:var(--danger);overflow-wrap:anywhere}.error:empty{display:none}.segments{display:flex;gap:4px;background:var(--subtle);padding:4px;border-radius:7px;width:max-content;margin-bottom:18px}.segments button{border:0;background:transparent}.segments button[aria-selected=true]{background:var(--bg);color:var(--accent);box-shadow:0 1px 3px #0001}.drop{width:100%;height:auto;min-height:112px;border:1px dashed var(--border);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px}.drop .arrow{font-size:24px;color:var(--accent)}.files{margin-top:14px}.file{display:flex;align-items:center;gap:10px;padding:12px 0}.file+.file{border-top:1px solid var(--border)}.name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.meta{font-size:12px;color:var(--muted);white-space:nowrap}[hidden]{display:none!important}a{color:var(--accent)}
        .download-details{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:12px 16px;margin:0;padding:4px 0}.download-details dt{color:var(--muted)}.download-details dd{margin:0;min-width:0;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}.download-details dd[data-download-field=path]{font-family:ui-monospace,SFMono-Regular,Consolas,monospace}
      </style><section class="shell"><header><h2></h2><button class="icon" data-i18n-aria-label="common.close">×</button></header><div class="body"></div><footer></footer></section>`;
      setMessage(shadow.querySelector('h2'), title);
      const body=shadow.querySelector('.body'),footer=shadow.querySelector('footer'),error=document.createElement('p');error.className='error';error.setAttribute('role','alert');
      let working=false,done=false;
      // 更新已打开的弹窗时保留用户输入、上传进度和当前操作。
      const record = { element, reject, refreshLanguage() {
        element.lang = locale();
        localize(shadow);
        refreshContent?.();
      } };
      const finish=value=>{if(done)return;done=true;dialogs.delete(record);element.close();element.remove();backdrop.remove();resolve(value);};
      const cancel=document.createElement('button');setMessage(cancel,'common.cancel');cancel.onclick=()=>{if(!working)finish(cancelled);};footer.append(cancel);
      const close=shadow.querySelector('header button');close.onclick=cancel.onclick;
      const button=(text,action)=>{
        const node=document.createElement('button');setMessage(node,text);node.className='primary';
        node.onclick=async()=>{if(working)return;working=true;setMessage(error,'');const controls=[...shadow.querySelectorAll('button,input,textarea')];const previous=controls.map(n=>n.disabled);controls.forEach(n=>n.disabled=true);
          try{await action();}catch(failure){setMessage(error,failure.message);}finally{working=false;controls.forEach((n,i)=>n.disabled=previous[i]);}};
        footer.append(node);return node;
      };
      const input=(label,type='text')=>{const wrapper=document.createElement('label'),caption=document.createElement('span'),node=document.createElement('input');setMessage(caption,label);node.type=type;wrapper.append(caption,node);body.append(wrapper);return node;};
      const refreshContent=build({element:body,container:element,footer,finish,button,input,error});
      body.append(error);
      record.refreshLanguage();
      dialogs.add(record);
      element.oncancel=event=>{event.preventDefault();if(!working)finish(cancelled);};
      // 遮罩独立命名，不改变本机其他弹窗的外观。
      element.dataset.ocFileDialog='';const backdrop=document.createElement('style');backdrop.textContent='dialog[data-oc-file-dialog]::backdrop{background:rgba(9,9,11,.36)}';element.append(backdrop);
      (document.querySelector('[role=dialog][data-state=open]')||document.body).append(element);element.showModal();
    });
  }
  async function perform(kind, options = {}) {
    if (kind === 'project-directories') {
      // 浏览和输入共用现有的宿主路径校验，其他目录弹窗保持原样。
      return dialog('browser.files.selectProjectDirectory', controls => projectPicker(controls, {
        multiple: options.allowMultiple === true,
        browseDirectory,
        resolve: path => api('resolve', { path, directory: true })
      }), []);
    }
    if (kind === 'prepare-drag') { prepared = { ...(await api('download', options)), source: options.path }; return true; }
    if (kind === 'download') {
      const target = await api('download', options);
      return dialog('browser.files.downloadTitle', ({ element, button, finish }) => {
        const refresh = appendDownloadDetails(element, target);
        button('browser.files.download', () => {
          // 在按钮点击中启动浏览器原生下载，临时链接不出现在弹窗界面。
          const link = document.createElement('a');
          link.href = target.href; link.download = target.name; link.hidden = true;
          element.append(link);
          try { link.click(); } finally { link.remove(); }
          finish(true);
        });
        return refresh;
      }, false);
    }
    if (kind === 'new-window' || kind === 'external') {
      if (kind === 'new-window' && (!options.path?.startsWith('/') || options.path.startsWith('//') || options.path.includes('\\'))) throw Error(t('browser.windows.invalidPath'));
      if (kind === 'external' && !/^https?:\/\//.test(options.url || '')) throw Error(t('browser.windows.unsupportedLink'));
      return dialog('browser.windows.openInBrowser', ({ element, finish }) => {
        const link = document.createElement('a'); setMessage(link, 'browser.windows.openTab');
        link.href = kind === 'external' ? options.url : windowUrl(options.path);
        link.target = '_blank'; link.rel = 'noopener noreferrer';
        link.onclick = () => finish(true); element.append(link);
      }, false);
    }
    if (kind === 'save') return dialog('browser.files.saveLocation', ({ input, button, finish, error }) => {
      const field = input('browser.files.hostSavePath'); field.placeholder = options.name || ''; let overwrite;
      button('browser.files.usePath', async () => { overwrite?.remove(); const result = await api('save', { path: field.value });
        if (result.exists) { setMessage(error, 'browser.files.alreadyExists', { path: result.path }); overwrite = button('browser.files.overwrite', () => finish(result.path)); }
        else finish(result.path);
      });
    }, null);
    if (kind !== 'pick' && kind !== 'directory') throw Error(t('browser.windows.unsupportedAction', { kind }));
    const directory = kind === 'directory' || options.kind === 'directory';
    return dialog(options.pickerTitle || options.title || (directory ? 'browser.files.addDirectory' : 'browser.files.addFile'), ({element,input,button,finish,error})=>{
      const field=input(directory?'browser.files.directoryPath':'browser.files.path');
      const hint=document.createElement('p');hint.className='hint';setMessage(hint,directory?'browser.files.hostDirectoryHint':'browser.files.hostFileHint');element.append(hint);
      let mode=directory?'path':'upload',files=[],uploaded=new Map(),uploading=null,list,picker,drop,uploadTab,pathTab;
      const renderFiles=()=>{
        list.replaceChildren();
        for (const file of files) {
          const row = document.createElement('div'), name = document.createElement('span');
          row.className = 'file';
          name.className = 'name';
          name.textContent = name.title = file.name;
          const meta = document.createElement('span');
          meta.className = 'meta';
          if (uploaded.has(file)) setMessage(meta, 'browser.files.uploaded');
          else if (uploading === file) setMessage(meta, 'browser.files.uploading');
          else meta.textContent = file.size < 1048576
            ? `${Math.ceil(file.size / 1024)} KB`
            : `${(file.size / 1048576).toFixed(1)} MB`;
          const remove = document.createElement('button');
          remove.className = 'icon';
          remove.disabled = submit.disabled;
          remove.textContent = '×';
          remove.setAttribute('aria-label', t('common.removeNamed', { name: file.name }));
          remove.onclick = () => {
            files = files.filter(candidate => candidate !== file);
            renderFiles();
          };
          row.append(name, meta, remove);
          list.append(row);
        }
      };
      const submit=button(directory?'browser.files.addDirectory':'browser.files.uploadAndAdd',async()=>{
        if(mode==='path'){const value=await api('resolve',{path:field.value,directory});finish(kind==='directory'?value.fsPath:[value]);return;}
        if(!files.length)throw Error('browser.files.selectFirst');
        try{for(let i=0;i<files.length;i++){setMessage(submit,'browser.files.uploadProgress',{index:i+1,count:files.length});if(!uploaded.has(files[i])){uploading=files[i];renderFiles();uploaded.set(files[i],await upload(files[i]));uploading=null;renderFiles();}}finish(files.map(f=>uploaded.get(f)));}
        finally{uploading=null;setMessage(submit,'browser.files.uploadAndAdd');renderFiles();queueMicrotask(()=>{for(const node of list.querySelectorAll('button'))node.disabled=false;});}
      });
      if(!directory){
        const tabs=document.createElement('div');tabs.className='segments';uploadTab=document.createElement('button');setMessage(uploadTab,'browser.files.upload');pathTab=document.createElement('button');setMessage(pathTab,'browser.files.pathTab');tabs.append(uploadTab,pathTab);element.prepend(tabs);
        picker=document.createElement('input');picker.type='file';picker.hidden=true;picker.multiple=options.allowMultiple!==false;picker.accept=options.imagesOnly?'image/*':(options.acceptedFileExtensions||[]).map(v=>'.'+v.replace(/^\./,'')).join(',');
        drop=document.createElement('button');drop.className='drop';drop.innerHTML='<span class="arrow">↑</span><span data-i18n="browser.files.chooseOrDrop"></span><span class="hint" data-i18n="browser.files.deviceUploadHint"></span>';drop.onclick=()=>picker.click();
        const select=chosen=>{files=picker.multiple?[...files,...chosen]:chosen.slice(0,1);setMessage(error,'');renderFiles();};picker.onchange=()=>{select([...picker.files]);picker.value='';};
        drop.ondragover=event=>{event.preventDefault();event.stopPropagation();};drop.ondrop=event=>{event.preventDefault();event.stopPropagation();if(!submit.disabled)select([...event.dataTransfer.files]);};
        list=document.createElement('div');list.className='files';element.append(drop,picker,list);
        const switchMode=value=>{mode=value;field.parentElement.hidden=hint.hidden=value!=='path';drop.hidden=list.hidden=value!=='upload';uploadTab.setAttribute('aria-selected',String(value==='upload'));pathTab.setAttribute('aria-selected',String(value==='path'));setMessage(submit,value==='upload'?'browser.files.uploadAndAdd':'browser.files.addFile');setMessage(error,'');};
        uploadTab.onclick=()=>switchMode('upload');pathTab.onclick=()=>switchMode('path');switchMode('upload');
        return renderFiles;
      }
    },kind==='directory'?null:[]);
  };
  // 弹窗内部拖放由上传区处理，页面拖放继续添加文件上下文。
  const drop = async event => {
    if(event.composedPath().some(node=>node?.dataset?.ocFileDialog!==undefined))return;
    if(!event.dataTransfer?.files?.length||ended)return;
    const files=[...event.dataTransfer.files];event.preventDefault();event.stopImmediatePropagation();
    try{for(const file of files)emit({type:'add-context-file',file:await upload(file)});}
    catch(error){void dialog('browser.files.uploadFailed',({element})=>{const text=document.createElement('p');text.textContent=error.message;element.append(text);},false);}
  };
  const over = event => { if (event.dataTransfer?.types?.includes('Files')) event.preventDefault(); };
  const drag = event => { dragEvent = event; queueMicrotask(() => { dragEvent = null; }); };
  document.addEventListener('drop', drop, true); document.addEventListener('dragover', over, true); document.addEventListener('dragstart', drag, true);
  return { perform,
    // 文件菜单下载失败时展示独立提示，不影响网页连接或当前聊天。
    async downloadFile(options) {
      try { return await perform('download', options); }
      catch (failure) {
        if (ended) return;
        try { await dialog('browser.files.downloadFailed', ({ element }) => {
          const text = document.createElement('p'); text.className = 'error'; text.textContent = failure.message; element.append(text);
        }, false); } catch { /* 连接关闭时弹窗随窗口动作一起释放。 */ }
      }
    },
    startDrag(options) { if (!dragEvent?.dataTransfer || prepared?.source !== options?.path) return false; const url = new URL(prepared.href, location.href).href; dragEvent.dataTransfer.setData('DownloadURL', `application/octet-stream:${prepared.name}:${url}`); dragEvent.dataTransfer.setData('text/uri-list', url); return true; },
    dispose() { ended = true; removeLanguageListener(); for (const item of dialogs) { item.element.remove(); item.reject(Error(t('browser.connection.sessionDisconnected'))); } dialogs.clear(); document.removeEventListener('drop', drop, true); document.removeEventListener('dragover', over, true); document.removeEventListener('dragstart', drag, true); }
  };
}
