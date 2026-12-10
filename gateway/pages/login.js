// 网关认证与本机账号登录分开，凭据仅提交到当前 OpenCodex 网关。
const form=document.getElementById('login');
const language=document.documentElement.lang;
if(form){
  const button=form.querySelector('button'),label=document.getElementById('submit-label'),errorBox=document.getElementById('error'),password=form.elements.password;
  const connectLabel=label.textContent;
  password.addEventListener('input',()=>{errorBox.textContent='';password.removeAttribute('aria-invalid');});
  form.onsubmit=async event=>{
    event.preventDefault();if(button.disabled)return;
    button.disabled=true;label.textContent=form.dataset.pendingLabel;form.setAttribute('aria-busy','true');errorBox.textContent='';password.removeAttribute('aria-invalid');
    try{
      const response=await fetch('/oc/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:password.value})});
      const result=await response.json();if(!response.ok)throw Error(result.error||form.dataset.errorLabel);
      location.replace('/');
    }catch(error){errorBox.textContent=error.message;password.setAttribute('aria-invalid','true');password.focus();}
    finally{button.disabled=false;label.textContent=connectLabel;form.removeAttribute('aria-busy');}
  };
}
else{
  // 等待页保持简洁的连接状态；具体诊断在启动器日志查看。
  const poll=async()=>{
    try{
      const response=await fetch('/oc/status',{cache:'no-store'});
      if(response.status===401){location.replace('/');return;}
      const value=await response.json();
      // 等待期间也采用启动器更新后的语言。
      if(value.phase==='attached'||(value.locale&&value.locale!==language)){location.reload();return;}
    }catch{/* 服务恢复后继续检查，不替换页面布局。 */}
    setTimeout(poll,2500);
  };
  void poll();
}
