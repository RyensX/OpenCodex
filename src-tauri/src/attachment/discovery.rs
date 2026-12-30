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
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::{Arc, LazyLock};
use std::time::Instant;

// 一次接入只追加一条双语日志，记录每条尝试路径，避免输出脚本或业务数据。
#[derive(Default)]
struct DiscoveryLog {
    zh: Vec<String>,
    en: Vec<String>,
}

impl DiscoveryLog {
    fn step(&mut self, start: Instant, zh: &str, en: &str) {
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        self.zh.push(format!("{zh} {ms:.1} ms"));
        self.en.push(format!("{en} {ms:.1} ms"));
    }
}

// 注入入口由构建器打包，源码可以正常使用模块依赖。
const RENDERER: &str = include_str!("../../../dist/renderer.js");
const ENHANCEMENTS: &str = include_str!("../../../dist/local-enhancements.js");
const LAUNCHER: &str = include_str!("../../../dist/launcher-enhancements.js");
const RPC: &str = include_str!("../../../dist/rpc.js");

// 版本跟随实际注入脚本，重启同一版启动器可以复用；更新后重新装配。
static RENDERER_VERSION: LazyLock<String> =
    LazyLock::new(|| URL_SAFE_NO_PAD.encode(Sha256::digest(RENDERER)));
static MAIN_VERSION: LazyLock<String> = LazyLock::new(|| {
    let (services, _) = launcher();
    URL_SAFE_NO_PAD.encode(
        Sha256::new()
            .chain_update(services)
            .chain_update(ENHANCEMENTS)
            .chain_update(RPC)
            .finalize(),
    )
});

fn launcher() -> (&'static str, &'static str) {
    if std::env::args().any(|arg| arg == "--headless") {
        (LAUNCHER, "OpenCodexLauncher.createLauncher")
    } else {
        ("", "undefined")
    }
}

struct Renderer {
    heap: bool,
    // 已安装的隔离上下文通过自身入口重连，无需再次固定 IPC 对象。
    pinned: Option<Value>,
    metadata: Value,
    wrappers: Vec<Value>,
}

impl Attachment {
    pub(super) async fn connect(
        &self,
        i: &Instance,
        initial: Option<process::Process>,
    ) -> Result<Live> {
        let p = match initial {
            Some(process) => process,
            None => {
                process::find(i)?.ok_or(Error::message("attachment.errors.instanceNotRunning"))?
            }
        };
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
        let mut log = DiscoveryLog::default();
        let started = Instant::now();
        let settings = self.settings.read().await.clone();
        let result = Self::install(cdp.clone(), settings, &p.executable, &mut log).await;
        if !log.zh.is_empty() && !result.as_ref().is_err_and(super::waiting_for_client) {
            let (zh, en) = if result.is_ok() {
                ("接入成功", "Attached")
            } else {
                ("接入失败", "Failed")
            };
            log.step(started, zh, en);
            self.log(i, log.zh.join("，"), log.en.join(", ")).await;
        }
        match result {
            Ok(l) => Ok(l),
            Err(e) => {
                cdp.close();
                Err(e)
            }
        }
    }
    // 重连复用隔离世界已有的安装入口；新窗口仍按能力发现 IPC 和运行环境。
    async fn renderer(
        cdp: &Cdp,
        isolated: i64,
        group: &str,
        log: &mut DiscoveryLog,
    ) -> Result<Option<Renderer>> {
        let started = Instant::now();
        // 先检查占用状态，避免在运行中的窗口触发耗时扫描、阻塞现有心跳。
        let expression = format!(
            "(()=>{{const r=globalThis.__ocRenderer;if(r?.inspect().live)return true;return r?.session==={} ? [r.metadata,r.wrappers] : null}})()",
            json!(*RENDERER_VERSION)
        );
        let mut cached = cdp.eval(expression, isolated).await?;
        if cached == true {
            return Err(Error::message("attachment.errors.windowInUse"));
        }
        if let Some(values) = cached.as_array_mut() {
            log.step(started, "IPC 缓存", "IPC cache");
            return Ok(Some(Renderer {
                heap: false,
                pinned: None,
                metadata: values[0].take(),
                wrappers: serde_json::from_value(values[1].take()).map_err(err)?,
            }));
        }
        // 监听器查找或引用读取失败时，只回退当前隔离上下文。
        let (found, heap) = match super::preload::discover(cdp, isolated, group, false).await {
            Ok(Some(pair)) => {
                log.step(started, "IPC 监听器", "IPC listener");
                (Some(pair), false)
            }
            result => {
                if result.is_err() {
                    log.step(started, "IPC 监听器 CDP 出错", "IPC listener CDP error");
                } else {
                    log.step(started, "IPC 监听器未匹配", "IPC listener unavailable");
                }
                let start = Instant::now();
                let fallback = super::preload::discover(cdp, isolated, group, true).await;
                log.step(start, "IPC 回退全堆扫描", "IPC heap fallback");
                (fallback?, true)
            }
        };
        // 释放临时引用，保留 oc-live 中的 IPC 接口。
        cdp.call("Runtime.releaseObjectGroup", json!({"objectGroup":group}))
            .await?;
        let Some((pinned, metadata)) = found else {
            return Ok(None);
        };
        cdp.scripts.lock().await.clear();
        cdp.call("Debugger.enable", json!({})).await?;
        let scripts = std::mem::take(&mut *cdp.scripts.lock().await);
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
        Ok(Some(Renderer {
            heap,
            pinned: Some(pinned),
            metadata,
            wrappers,
        }))
    }

    // 只在当前主窗口解析模块与服务引用，CDP 负责取回代理目标，不传输业务对象。
    async fn desktop_objects(cdp: &Cdp, main: i64, group: &str) -> Result<Option<Value>> {
        let candidate = cdp
            .call(
                "Runtime.evaluate",
                json!({
                    "contextId":main, "objectGroup":group, "awaitPromise":true,
                    "expression":format!("(()=>{{{RPC};return OpenCodexRpc.findDesktop()}})()")
                }),
            )
            .await?;
        let Some(id) = candidate["result"]
            .get("objectId")
            .filter(|_| candidate.get("exceptionDetails").is_none())
        else {
            return Ok(None);
        };
        let Some(stub) = Self::property(cdp, id, "result", "stub").await? else {
            return Ok(None);
        };
        let Some(target) = Self::property(cdp, &stub, "internalProperties", "[[Target]]").await?
        else {
            return Ok(None);
        };
        let found = cdp
            .call(
                "Runtime.callFunctionOn",
                json!({
                    "objectId":id, "objectGroup":group, "arguments":[{"objectId":target}],
                    "functionDeclaration":"function(target){return this.resolve(target)}"
                }),
            )
            .await?;
        Ok(found["result"]
            .get("objectId")
            .filter(|_| found.get("exceptionDetails").is_none())
            .cloned())
    }

    async fn property(cdp: &Cdp, id: &Value, list: &str, name: &str) -> Result<Option<Value>> {
        let props = cdp
            .call(
                "Runtime.getProperties",
                json!({"objectId":id,"ownProperties":true}),
            )
            .await?;
        Ok(props[list]
            .as_array()
            .into_iter()
            .flatten()
            .find(|item| item["name"] == name)
            .and_then(|item| item["value"].get("objectId"))
            .cloned())
    }

    async fn mount_main(
        live: &Live,
        settings: &Value,
        group: &str,
        log: &mut DiscoveryLog,
    ) -> Result<()> {
        let cdp = &live.cdp;
        let main = live.main;
        let marker = json!(live.marker);
        let version = json!(*MAIN_VERSION);
        // 复用前先重新注册本次 CDP 连接的消息绑定。
        let bindings = [
            "__ocUi",
            "__ocEnhancement",
            "__ocActivity",
            "__ocLauncher",
            "__ocReleaseOpened",
            "__ocTokenUsage",
        ];
        futures_util::future::try_join_all(bindings.into_iter().map(|name| {
            cdp.call(
                "Runtime.addBinding",
                json!({"name":name,"executionContextId":main}),
            )
        }))
        .await?;
        let resume = format!(
            "globalThis.__ocRpc?.version === {version} && globalThis.__ocRpc.reconnect({settings},{marker})"
        );
        let start = Instant::now();
        match cdp.eval(resume, main).await {
            Ok(v) if v == true => {
                log.step(start, "主窗口缓存", "Main cache");
                return Ok(());
            }
            Err(_) => {
                log.step(start, "主窗口缓存挂载失败", "Main cache mount failed");
                Self::rollback_main(live).await?;
            }
            _ => {}
        }
        let start = Instant::now();
        match Self::desktop_objects(cdp, main, group).await {
            Ok(Some(objects)) => {
                log.step(start, "主窗口模块查找", "Main module lookup");
                let mount = Instant::now();
                match Self::attach_objects(live, settings, objects).await {
                    Ok(()) => {
                        log.step(mount, "模块挂载成功", "Module mounted");
                        return Ok(());
                    }
                    Err(_) => {
                        log.step(mount, "模块挂载失败", "Module mount failed");
                        Self::rollback_main(live).await?;
                    }
                }
            }
            Ok(None) => log.step(start, "主窗口模块未匹配", "Main modules unavailable"),
            Err(_) => log.step(start, "主窗口模块 CDP 出错", "Main module CDP error"),
        }
        // 每次接入最多尝试一次旧主窗口路径，失败交给现有重连循环。
        let start = Instant::now();
        let fallback = async {
            let prototype = cdp
                .call(
                    "Runtime.evaluate",
                    json!({"expression":"Object.prototype","contextId":main,"objectGroup":group}),
                )
                .await?;
            let objects = cdp
                .call(
                    "Runtime.queryObjects",
                    json!({
                        "prototypeObjectId": prototype["result"]["objectId"],
                        "objectGroup": group
                    }),
                )
                .await?;
            Self::attach_objects(live, settings, objects["objects"]["objectId"].clone()).await
        }
        .await;
        log.step(
            start,
            "主窗口回退全堆扫描及挂载",
            "Main heap fallback and mount",
        );
        fallback
    }

    async fn rollback_main(live: &Live) -> Result<()> {
        // 不关闭 CDP，先撤销本次安装的订阅和代理，再用相同连接尝试旧路径。
        super::launcher::disconnect(live);
        let marker = json!(live.marker);
        let cleanup = format!(
            "for(const r of [globalThis.__ocRpc,globalThis.__ocEnhancements])if(r?.owner==={marker})r.dispose()"
        );
        live.cdp.eval(cleanup, live.main).await?;
        Ok(())
    }

    async fn attach_objects(live: &Live, settings: &Value, objects: Value) -> Result<()> {
        let cdp = &live.cdp;
        let marker = json!(live.marker);
        let version = json!(*MAIN_VERSION);
        let (services, factory) = launcher();
        let result = value(cdp.call("Runtime.callFunctionOn", json!({
            "objectId": objects,
            "functionDeclaration": format!("function(){{{services};{ENHANCEMENTS};{RPC};return OpenCodexRpc.install(this,{settings},{marker},{version},OpenCodexEnhancements.mountLocal,{factory})}}"),
            "returnByValue": true
        })).await?)?;
        if let Some(detail) = result["waitingForClient"].as_str() {
            return Err(Error::with_values(
                super::CLIENT_NOT_READY,
                [("detail", detail.to_owned())],
            ));
        }
        Ok(())
    }

    async fn mount_renderer(live: &Live, pinned: Option<Value>) -> Result<()> {
        let cdp = &live.cdp;
        let marker = &live.marker;
        let isolated = live.isolated;
        if let Some(pinned) = pinned {
            value(cdp.call("Runtime.callFunctionOn", json!({
                "objectId": pinned["result"]["objectId"],
                "functionDeclaration": format!("function(wrappers){{{RENDERER};return OpenCodexRenderer.install(this,{},{},{},wrappers)}}", json!(marker), json!(*RENDERER_VERSION), live.metadata),
                "arguments": [{"value":live.wrappers}],
                "returnByValue": true
            })).await?)?;
        } else {
            cdp.eval(
                format!("globalThis.__ocRenderer.reconnect({})", json!(marker)),
                isolated,
            )
            .await?;
        }
        Ok(())
    }

    async fn install(
        cdp: Cdp,
        settings: Value,
        _executable: &str,
        log: &mut DiscoveryLog,
    ) -> Result<Live> {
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
            let Some(Renderer {
                heap,
                pinned,
                metadata,
                wrappers,
            }) = Self::renderer(&cdp, isolated, group, log).await?
            else {
                continue;
            };
            let marker = format!("oc-rust-{}", uuid::Uuid::new_v4());
            // Windows 和 Linux 使用客户端公开的应用版本，读取过程不触发遥测或修改宿主状态。
            #[cfg(any(windows, target_os = "linux"))]
            let runtime_version = cdp
                .eval(
                    include_str!("../../../src/bridge/app-version.js").into(),
                    main,
                )
                .await
                .ok()
                .and_then(|value| crate::process::RuntimeVersion::from_value(_executable, value));
            #[cfg(not(any(windows, target_os = "linux")))]
            let runtime_version = None;
            let mut live = Live {
                assets: Arc::default(),
                cdp: cdp.clone(),
                isolated,
                main,
                metadata,
                wrappers,
                marker: marker.clone(),
                runtime_version,
            };
            // 回退仅作用于出错的查找路径，最终失败时统一卸载。
            let result: Result<()> = async {
                cdp.call(
                    "Runtime.addBinding",
                    json!({"name":"__ocNative","executionContextId":isolated}),
                )
                .await?;
                Self::mount_main(&live, &settings, group, log).await?;
                let start = Instant::now();
                if let Err(error) = Self::mount_renderer(&live, pinned).await {
                    if heap {
                        return Err(error);
                    }
                    log.step(start, "IPC 挂载失败", "IPC mount failed");
                    // 扫描可能超过心跳租约，先卸载本轮桥接，扫描完成后再重新挂载。
                    Self::rollback_main(&live).await?;
                    let cleanup = format!(
                        "if(globalThis.__ocRenderer?.owner==={})globalThis.__ocRenderer.dispose()",
                        json!(marker)
                    );
                    cdp.eval(cleanup, isolated).await?;
                    let start = Instant::now();
                    let pair = super::preload::discover(&cdp, isolated, group, true).await;
                    log.step(start, "IPC 回退全堆扫描", "IPC heap fallback");
                    let (ipc, metadata) =
                        pair?.ok_or(Error::message("attachment.errors.ipcDiscoveryFailed"))?;
                    live.metadata = metadata;
                    Self::mount_main(&live, &settings, group, log).await?;
                    Self::mount_renderer(&live, Some(ipc)).await?;
                }
                Ok(())
            }
            .await;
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
