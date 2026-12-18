//! 附着生命周期与资源访问；能力发现由 discovery 子模块承担。
mod activity;
mod counters;
pub use counters::{counters, increment, load_counters};
mod discovery;
pub(crate) mod launcher;
mod preload;
use crate::assets::{policy, Asset, Generation};
use crate::{
    cdp::Cdp,
    config::Instance,
    enhancements::token_usage::{UsageQuery, UsageSource},
    error::{err, Error, Result},
    locale::Locale,
};
use base64::Engine;
use serde_json::{json, Value};
use std::sync::Arc;
use tokio::sync::{broadcast, watch, RwLock};
const CLIENT_NOT_READY: &str = "attachment.errors.clientNotReady";

fn waiting_for_client(error: &Error) -> bool {
    matches!(
        error,
        Error::Message {
            id: CLIENT_NOT_READY,
            ..
        }
    )
}

#[derive(Clone)]
pub struct Live {
    assets: Arc<Generation>,
    pub cdp: Cdp,
    pub isolated: i64,
    pub main: i64,
    pub metadata: Value,
    pub wrappers: Vec<Value>,
    pub marker: String,
    #[cfg(windows)]
    pub runtime_version: Option<crate::process::RuntimeVersion>,
}
#[derive(Clone)]
pub struct Attachment {
    // 每个消息只复制附着句柄，避免反复复制 preload 源码和启动元数据。
    pub live: Arc<RwLock<Option<Arc<Live>>>>,
    instance_id: String,
    state: Arc<RwLock<Value>>,
    pub frames: broadcast::Sender<Arc<Value>>,
    pub diagnostics: Arc<RwLock<Vec<Value>>>,
    pub settings: Arc<RwLock<Value>>,
    usage: UsageSource,
}
impl Attachment {
    pub fn new(instance_id: String, usage: UsageSource) -> Self {
        let (frames, _) = broadcast::channel(4096);
        Self {
            live: Arc::new(RwLock::new(None)),
            instance_id,
            state: Arc::new(RwLock::new(json!({"phase":"stopped"}))),
            frames,
            diagnostics: Arc::new(RwLock::new(vec![])),
            settings: Arc::new(RwLock::new(json!({}))),
            usage,
        }
    }
    pub async fn status(&self, locale: Locale) -> Value {
        // 对外仍返回单一消息字段，切换语言时可以重新读取当前状态。
        let mut status = self.state.read().await.clone();
        let english = status.as_object_mut().unwrap().remove("messageEn");
        if let (Locale::English, Some(message)) = (locale, english) {
            status["message"] = message;
        }
        status
    }
    pub async fn set_status(&self, mut status: Value, message: &str) {
        status["message"] = json!(Locale::Chinese.text(message));
        status["messageEn"] = json!(Locale::English.text(message));
        self.publish_status(status).await;
    }
    async fn publish_status(&self, status: Value) {
        *self.state.write().await = status;
        crate::app::instance_changed(&self.instance_id);
    }
    // 设置和调度记录通过独立控制通道同步，不混入官方业务 IPC。
    pub async fn update_settings(&self, settings: Value) {
        *self.settings.write().await = settings.clone();
        if let Some(live) = self.live.read().await.clone() {
            let _ = live
                .cdp
                .eval(
                    format!("globalThis.__ocEnhancements?.update({settings})"),
                    live.main,
                )
                .await;
        }
    }
    // 通过已附着的增强运行时查询当前宿主的模型目录。
    pub async fn list_models(&self) -> Result<Value> {
        let live = self.runtime(None).await?;
        live.cdp
            .eval("globalThis.__ocEnhancements.listModels()".into(), live.main)
            .await
    }
    // 网页与桌面共享本实例的模型目录和分类服务。
    pub async fn select_route(&self, query: Value) -> Result<Value> {
        let live = self.runtime(None).await?;
        live.cdp
            .eval(
                format!("globalThis.__ocEnhancements.selectRoute({query})"),
                live.main,
            )
            .await
    }
    pub async fn route(&self, record: &Value) {
        if let Some(live) = self.live.read().await.clone() {
            let _ = live
                .cdp
                .eval(
                    format!("globalThis.__ocEnhancements?.acceptRoute({record})"),
                    live.main,
                )
                .await;
        }
    }
    // 网页旧连接保留的任务只允许发往原先附着的宿主。
    async fn runtime(&self, expected: Option<&str>) -> Result<Arc<Live>> {
        let live = self
            .live
            .read()
            .await
            .clone()
            .ok_or(Error::message("attachment.errors.hostDisconnected"))?;
        if expected.is_some_and(|marker| live.marker != marker) {
            return Err(Error::message("attachment.errors.hostChanged"));
        }
        Ok(live)
    }
    pub async fn send(&self, frame: Value, expected: Option<&str>) -> Result<Value> {
        let live = self.runtime(expected).await?;
        live.cdp
            .eval(format!("__ocRenderer.receive({frame})"), live.isolated)
            .await
    }
    pub async fn answer(&self, frame: Value, expected: Option<&str>) -> Result<Value> {
        let live = self.runtime(expected).await?;
        live.cdp
            .eval(format!("__ocRpc.answer({frame})"), live.main)
            .await
    }
    pub async fn resource(&self, path: &str) -> Result<Asset> {
        let live = self
            .live
            .read()
            .await
            .clone()
            .ok_or(Error::message("attachment.errors.hostDisconnected"))?;
        if !path.starts_with('/') || path.starts_with("//") {
            return Err(Error::message("gateway.resources.errors.invalidPath"));
        }
        let url = json!(format!("app://-{path}"));
        let cache = live.assets.clone();
        let mode = policy(path);
        cache.read(path.to_owned(), async move {
            let r=live.cdp.eval(format!("(async()=>{{const r=await fetch({url},{{cache:'no-store'}});const b=new Uint8Array(await r.arrayBuffer());let s='';for(let i=0;i<b.length;i+=8192)s+=String.fromCharCode(...b.subarray(i,i+8192));return {{status:r.status,type:r.headers.get('content-type'),base64:btoa(s)}}}})()"),live.main).await?;
            let data=base64::engine::general_purpose::STANDARD.decode(r["base64"].as_str().ok_or(Error::message("gateway.resources.errors.dataMissing"))?).map_err(err)?;
            Ok(Asset::new(r["status"].as_u64().ok_or(Error::message("gateway.resources.errors.statusMissing"))? as u16,r["type"].as_str().unwrap_or("application/octet-stream").to_owned(),data.into(),mode))
        }).await
    }
    pub async fn run(
        self,
        i: Instance,
        root: std::path::PathBuf,
        mut initial: Option<crate::process::Process>,
        mut stop: watch::Receiver<bool>,
    ) {
        // 冷启动先快速探测，长时间离线时恢复原来的三秒间隔。
        let mut delay_ms = 100;
        let mut attempt = 0;
        let mut last_error = None;
        let mut waiting_since = None;
        while !*stop.borrow() {
            attempt += 1;
            self.set_status(
                json!({"phase":"connecting","attempt":attempt}),
                "attachment.status.connecting",
            )
            .await;
            let result = self.connect(&i, initial.take()).await;
            match result {
                Ok(live) => {
                    delay_ms = 100;
                    last_error = None;
                    waiting_since = None;
                    if *stop.borrow() {
                        Self::clean(&live).await;
                        break;
                    }
                    let live = Arc::new(live);
                    let mut events = live.cdp.events.subscribe();
                    *self.live.write().await = Some(live.clone());
                    let _ = self.frames.send(Arc::new(json!({"op":"attached"})));
                    self.set_status(
                        json!({"phase":"attached","instance":i.id}),
                        "attachment.status.connected",
                    )
                    .await;
                    let mut heartbeat = tokio::time::interval(std::time::Duration::from_secs(2));
                    loop {
                        tokio::select! {
                            _ = stop.changed() => break,
                            _ = heartbeat.tick() => {
                                if live.cdp.eval("__ocRenderer.renew()".into(), live.isolated).await.is_err() { break; }
                                if live.cdp.eval("globalThis.__ocEnhancements.heartbeat()".into(), live.main).await.is_err() { break; }
                            }
                            event = events.recv() => {
                                let Ok(event) = event else { break };
                                match event["method"].as_str().unwrap_or("") {
                                    "closed" | "Runtime.executionContextsCleared" => break,
                                    "Runtime.bindingCalled" => {
                                        let name = event["params"]["name"].as_str().unwrap_or("");
                                        if name == "__ocLauncher" && event["params"]["executionContextId"] == live.main {
                                            launcher::forward(&live, &i.id, &event["params"]["payload"]);
                                            continue;
                                        }
                                        if name == "__ocActivity" && event["params"]["executionContextId"] == live.main {
                                            self.activity(&i, &root, &event["params"]["payload"]).await;
                                            continue;
                                        }
                                        if name == "__ocReleaseOpened" && event["params"]["executionContextId"] == live.main {
                                            if let Some(version) = event["params"]["payload"].as_str() {
                                                // 将桌面点击交给当前实例，与网页端共用处理逻辑。
                                                let _ = self.frames.send(Arc::new(json!({"op":"release-opened","version":version})));
                                            }
                                            continue;
                                        }
                                        if name == "__ocTokenUsage" && event["params"]["executionContextId"] == live.main {
                                            self.answer_usage(live.clone(), &event["params"]["payload"]).await;
                                            continue;
                                        }
                                        if ["__ocNative", "__ocUi", "__ocEnhancement"].contains(&name) {
                                            if let Ok(mut frame) = serde_json::from_str::<Value>(event["params"]["payload"].as_str().unwrap_or("")) {
                                                if name == "__ocUi" { frame["op"] = json!("ui"); }
                                                if name == "__ocEnhancement" { frame = json!({"op":"route","value":frame}); }
                                                let event = if name == "__ocEnhancement" {
                                                    frame
                                                } else {
                                                    json!({"runtime":live.marker,"host":frame})
                                                };
                                                let _ = self.frames.send(Arc::new(event));
                                            }
                                        }
                                    }
                                    _ => {}
                                }
                            }
                        }
                    }
                    self.set_status(
                        json!({"phase":"connecting"}),
                        "attachment.status.connecting",
                    )
                    .await;
                    *self.live.write().await = None;
                    let _ = self.frames.send(Arc::new(json!({"op":"detached"})));
                    Self::clean(&live).await;
                }
                Err(error) => {
                    // 连接详情进入运行日志，相同连续重试错误仅记录一次。
                    let chinese = error.localized(Locale::Chinese);
                    let english = error.localized(Locale::English);
                    // 连续等待满一个最大重试间隔后只记录一次，忽略每轮脚本堆栈差异。
                    let waiting = waiting_for_client(&error);
                    let should_log = if waiting {
                        let since = waiting_since.get_or_insert_with(std::time::Instant::now);
                        since.elapsed().as_millis() >= 3000
                            && !last_error.as_ref().is_some_and(waiting_for_client)
                    } else {
                        waiting_since = None;
                        last_error.as_ref() != Some(&error)
                    };
                    if last_error == Some(Error::message("attachment.errors.windowMissing"))
                        && error != Error::message("attachment.errors.windowMissing")
                    {
                        delay_ms = 100;
                        last_error = None;
                    }
                    if should_log {
                        let failure = |locale: Locale, detail: &str| {
                            locale.format(
                                "launcher.logs.attachmentFailed",
                                &[("name", i.display_name(locale)), ("detail", detail)],
                            )
                        };
                        let mut logs = self.diagnostics.write().await;
                        logs.push(json!({
                            "time":crate::auth::now(),
                            "message":failure(Locale::Chinese, &chinese),
                            "messageEn":failure(Locale::English, &english)
                        }));
                        if logs.len() > 200 {
                            logs.remove(0);
                        }
                        last_error = Some(error.clone());
                    }
                    if waiting {
                        self.set_status(
                            json!({"phase":"waiting"}),
                            "attachment.status.waitingForClient",
                        )
                        .await;
                    } else {
                        self.publish_status(
                            json!({"phase":"waiting","message":chinese,"messageEn":english}),
                        )
                        .await;
                    }
                }
            }
            if !*stop.borrow() {
                tokio::select! {
                    _ = tokio::time::sleep(std::time::Duration::from_millis(delay_ms)) => {},
                    _ = stop.changed() => break,
                }
                delay_ms = (delay_ms * 2).min(3000);
            }
        }
        self.publish_status(json!({"phase":"stopped"})).await;
    }
    async fn answer_usage(&self, live: Arc<Live>, payload: &Value) {
        let Ok(request) = serde_json::from_str::<Value>(payload.as_str().unwrap_or("")) else {
            return;
        };
        let Some(id) = request["id"]
            .as_u64()
            .filter(|_| request["owner"] == live.marker)
        else {
            return;
        };
        let Ok(query) = serde_json::from_value::<UsageQuery>(request["query"].clone()) else {
            return;
        };
        let enabled = self.settings.read().await["enhancements"][query.setting()] == true;
        let source = self.usage.clone();
        let settings = self.settings.clone();
        // 文件读取独立于 CDP 事件循环，回复只交给发起查询的那一代窗口。
        tokio::spawn(async move {
            let result = if enabled {
                source.read(query).await
            } else {
                Ok(json!({}))
            };
            let reply = match result {
                Ok(value) => json!({"value":value}),
                Err(error) => {
                    let locale = Locale::from_tag(
                        settings.read().await["locale"].as_str().unwrap_or_default(),
                    );
                    json!({"error":error.localized(locale)})
                }
            };
            let owner = json!(live.marker);
            let _ = live.cdp.eval(
                format!("if(globalThis.__ocEnhancements?.owner==={owner})globalThis.__ocEnhancements.acceptUsage({id},{reply})"),
                live.main,
            ).await;
        });
    }
    async fn clean(live: &Live) {
        launcher::disconnect(live);
        let marker = json!(live.marker);
        for (context, name) in [
            (live.main, "__ocEnhancements"),
            (live.isolated, "__ocRenderer"),
            (live.main, "__ocRpc"),
        ] {
            let _ = tokio::time::timeout(
                std::time::Duration::from_secs(2),
                live.cdp.eval(
                    format!("if(globalThis.{name}?.owner==={marker})globalThis.{name}.dispose()"),
                    context,
                ),
            )
            .await;
        }
        live.cdp.close();
    }
}
