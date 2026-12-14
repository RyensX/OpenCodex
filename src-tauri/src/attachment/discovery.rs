//! 本机上下文、IPC 与 preload 发现，以及桥接脚本安装。
use super::{Attachment, Live};
use crate::{
    cdp::Cdp,
    config::Instance,
    error::{err, Error, Result},
};
use crate::{
    cdp::{value, wrapper},
    process,
};
use serde_json::{json, Value};
use std::sync::Arc;
// 注入入口由构建器打包，源码可以正常使用模块依赖。
const RENDERER: &str = include_str!("../../../dist/renderer.js");
const ENHANCEMENTS: &str = include_str!("../../../dist/local-enhancements.js");
const LAUNCHER: &str = include_str!("../../../dist/launcher-enhancements.js");
const RPC: &str = include_str!("../../../dist/rpc.js");
impl Attachment {
    pub(super) async fn connect(&self, i: &Instance) -> Result<Live> {
        let p = process::find(i)?.ok_or(Error::message("attachment.errors.instanceNotRunning"))?;
        let port = p
            .port
            .ok_or(Error::message("attachment.errors.cdpDisabled"))?;
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(3))
            .build()
            .map_err(err)?;
        let targets: Vec<Value> = client
            .get(format!("http://127.0.0.1:{port}/json/list"))
            .send()
            .await
            .map_err(err)?
            .json()
            .await
            .map_err(err)?;
        let target = targets
            .iter()
            .find(|t| {
                t["type"] == "page" && t["url"].as_str().unwrap_or("").starts_with("app://-/")
            })
            .ok_or(Error::message("attachment.errors.windowMissing"))?;
        let cdp = Cdp::connect(
            target["webSocketDebuggerUrl"]
                .as_str()
                .ok_or(Error::message("attachment.errors.cdpAddressMissing"))?,
        )
        .await?;
        match Self::install(
            cdp.clone(),
            self.settings.read().await.clone(),
            &p.executable,
        )
        .await
        {
            Ok(l) => Ok(l),
            Err(e) => {
                cdp.close();
                Err(e)
            }
        }
    }
    async fn install(cdp: Cdp, settings: Value, _executable: &str) -> Result<Live> {
        let contexts = cdp.contexts.lock().await.clone();
        let main = contexts
            .values()
            .find(|v| v["auxData"]["isDefault"] == true)
            .and_then(|v| v["id"].as_i64())
            .ok_or(Error::message("attachment.errors.rendererNotReady"))?;
        for context in contexts
            .values()
            .filter(|v| v["auxData"]["type"] == "isolated")
        {
            let isolated = context["id"].as_i64().unwrap();
            let group = "oc-discovery";
            let prototype=cdp.call("Runtime.evaluate",json!({"expression":"Object.prototype","contextId":isolated,"objectGroup":group})).await?;
            let heap=cdp.call("Runtime.queryObjects",json!({"prototypeObjectId":prototype["result"]["objectId"],"objectGroup":group})).await?;
            let selected=cdp.call("Runtime.callFunctionOn",json!({"objectId":heap["objects"]["objectId"],"objectGroup":group,"functionDeclaration":"function(){return this.filter(x=>{try{return !Object.hasOwn(x,'constructor')&&['invoke','send','sendSync','on','emit','postMessage','sendToHost'].every(k=>typeof x[k]==='function')}catch{return false}})}"})).await?;
            let properties = cdp
                .call(
                    "Runtime.getProperties",
                    json!({"objectId":selected["result"]["objectId"]}),
                )
                .await?;
            let objects: Vec<_> = properties["result"]
                .as_array()
                .ok_or(Error::message("attachment.errors.ipcUnavailable"))?
                .iter()
                .filter(|v| v["name"].as_str().unwrap_or("").parse::<u64>().is_ok())
                .collect();
            if objects.len() != 1 {
                let _ = cdp
                    .call("Runtime.releaseObjectGroup", json!({"objectGroup":group}))
                    .await;
                continue;
            }
            let pinned=cdp.call("Runtime.callFunctionOn",json!({"objectId":objects[0]["value"]["objectId"],"objectGroup":"oc-live","functionDeclaration":"function(){return this}"})).await?;
            let metadata=value(cdp.call("Runtime.callFunctionOn",json!({"objectId":heap["objects"]["objectId"],"returnByValue":true,"functionDeclaration":"function(){const x=this.find(x=>Object.hasOwn(x,'platform')&&x.type==='renderer'&&x.versions?.electron);if(!x)throw Error('Renderer metadata unavailable');return {platform:x.platform,arch:x.arch,versions:x.versions,version:x.version,type:x.type,sandboxed:x.sandboxed,contextIsolated:x.contextIsolated,argv:[]}}"})).await?)?;
            cdp.scripts.lock().await.clear();
            cdp.call("Debugger.enable", json!({})).await?;
            let scripts = cdp.scripts.lock().await.clone();
            let mut wrappers = vec![];
            for script in scripts
                .iter()
                .filter(|x| x["executionContextId"] == isolated)
            {
                let s = cdp
                    .call(
                        "Debugger.getScriptSource",
                        json!({"scriptId":script["scriptId"]}),
                    )
                    .await?;
                if let Some(w) = wrapper(s["scriptSource"].as_str().unwrap_or("")) {
                    wrappers.push(w)
                }
            }
            cdp.call("Debugger.disable", json!({})).await?;
            if wrappers.is_empty() {
                return Err(Error::message("attachment.errors.preloadMissing"));
            }
            if cdp
                .eval(
                    "globalThis.__ocRenderer?.inspect().live===true".into(),
                    isolated,
                )
                .await?
                == true
            {
                return Err(Error::message("attachment.errors.windowInUse"));
            }
            let marker = format!("oc-rust-{}", uuid::Uuid::new_v4());
            // Windows 使用客户端公开的应用版本，读取过程不触发遥测或修改宿主状态。
            #[cfg(windows)]
            let runtime_version = cdp
                .eval(
                    include_str!("../../../src/bridge/app-version.js").into(),
                    main,
                )
                .await
                .ok()
                .and_then(|value| crate::process::RuntimeVersion::from_value(_executable, value));
            let live = Live {
                assets: Arc::default(),
                cdp: cdp.clone(),
                isolated,
                main,
                metadata,
                wrappers,
                marker: marker.clone(),
                #[cfg(windows)]
                runtime_version,
            };
            // 安装次序保持增强、RPC、隔离世界 renderer；任一步失败沿用统一卸载。
            let result: Result<()> = async {
                cdp.call("Runtime.addBinding", json!({"name":"__ocNative","executionContextId":isolated})).await?;
                cdp.call("Runtime.addBinding", json!({"name":"__ocUi","executionContextId":main})).await?;
                // 命令行模式没有启动器窗口，由当前实例加载共享服务入口。
                let (services, factory) = if std::env::args().any(|arg| arg == "--headless") {
                    (LAUNCHER, "OpenCodexLauncher.createLauncher")
                } else {
                    ("", "undefined")
                };
                let prototype = cdp.call("Runtime.evaluate", json!({"expression":"Object.prototype","contextId":main,"objectGroup":group})).await?;
                let objects = cdp.call("Runtime.queryObjects", json!({"prototypeObjectId":prototype["result"]["objectId"],"objectGroup":group})).await?;
                cdp.call("Runtime.addBinding", json!({"name":"__ocEnhancement","executionContextId":main})).await?;
                cdp.call("Runtime.addBinding", json!({"name":"__ocActivity","executionContextId":main})).await?;
                cdp.call("Runtime.addBinding", json!({"name":"__ocLauncher","executionContextId":main})).await?;
                cdp.call("Runtime.addBinding", json!({"name":"__ocReleaseOpened","executionContextId":main})).await?;
                cdp.call("Runtime.addBinding", json!({"name":"__ocTokenUsage","executionContextId":main})).await?;
                value(cdp.call("Runtime.callFunctionOn", json!({
                    "objectId": objects["objects"]["objectId"],
                    "functionDeclaration": format!("function(){{{services};{ENHANCEMENTS};OpenCodexEnhancements.mountLocal(this,{settings},{},record=>globalThis.__ocEnhancement(JSON.stringify(record)),{factory});return true}}", json!(marker)),
                    "returnByValue": true
                })).await?)?;
                value(cdp.call("Runtime.callFunctionOn", json!({
                    "objectId": objects["objects"]["objectId"],
                    "functionDeclaration": format!("function(){{{RPC};return OpenCodexRpc.mountRpc(this,{})}}", json!(marker)),
                    "returnByValue": true
                })).await?)?;
                value(cdp.call("Runtime.callFunctionOn", json!({
                    "objectId": pinned["result"]["objectId"],
                    "functionDeclaration": format!("function(){{{RENDERER};return OpenCodexRenderer.install(this,{})}}", json!(marker)),
                    "returnByValue": true
                })).await?)?;
                Ok(())
            }.await;
            let _ = cdp
                .call("Runtime.releaseObjectGroup", json!({"objectGroup":group}))
                .await;
            if let Err(e) = result {
                Self::clean(&live).await;
                return Err(e);
            }
            return Ok(live);
        }
        Err(Error::message("attachment.errors.ipcDiscoveryFailed"))
    }
}
