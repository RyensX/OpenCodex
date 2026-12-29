//! 单实例网关装配和后台任务；协议、文件与连接管理由子模块负责。
mod background;
mod bootstrap;
mod connections;
mod files;
mod http;
mod websocket;
use crate::{
    attachment::Attachment,
    auth::Auth,
    config::{Config, Instance},
    enhancements::token_usage::{Prices, UsageSource},
    error::{err, Result},
};
use axum::{routing::get, Router};
use connections::Connections;
use files::Ticket;
use http::{empty, handle};
use serde_json::{json, Value};
use std::{collections::HashMap, net::SocketAddr, path::PathBuf, sync::Arc};
use tokio::sync::{watch, Mutex, RwLock};
use websocket::ws;
pub struct Gateway {
    #[cfg(test)]
    received: Mutex<Vec<Value>>,
    pub attachment: Attachment,
    auth: Mutex<Auth>,
    connections: Connections,
    tickets: Mutex<HashMap<String, Ticket>>,
    pub settings: RwLock<Value>,
    settings_updates: Mutex<()>,
    prices: Arc<Prices>,
    usage: UsageSource,
    routes: Mutex<Vec<Value>>,
    opened_release: Mutex<Option<String>>,
    root: PathBuf,
    pub instance: Instance,
    pub fixture: bool,
}
pub struct Running {
    pub gateway: Arc<Gateway>,
    stop: watch::Sender<bool>,
    tasks: Vec<tokio::task::JoinHandle<()>>,
}
impl Running {
    pub async fn stop(self) {
        let _ = self.stop.send(true);
        self.gateway.close_all(4001, "Instance disconnected").await;
        for task in self.tasks {
            let _ = task.await;
        }
    }
}
impl Gateway {
    pub async fn start(
        root: PathBuf,
        config: Config,
        instance: Instance,
        fixture: bool,
        prices: Arc<Prices>,
    ) -> Result<Running> {
        Self::start_with_process(root, config, instance, fixture, prices, None).await
    }
    // 仅第一次尝试使用启动器刚读取的进程信息。
    pub async fn start_with_process(
        root: PathBuf,
        config: Config,
        instance: Instance,
        fixture: bool,
        prices: Arc<Prices>,
        initial: Option<crate::process::Process>,
    ) -> Result<Running> {
        let listener = tokio::net::TcpListener::bind((
            if instance.lan { "0.0.0.0" } else { "127.0.0.1" },
            instance.web_port,
        ))
        .await
        .map_err(err)?;
        let usage = UsageSource::new(&instance);
        let settings = config.runtime_settings();
        let g = Arc::new(Self {
            #[cfg(test)]
            received: Mutex::new(vec![]),
            attachment: Attachment::new(instance.id.clone(), usage.clone()),
            auth: Mutex::new(Auth::new(
                instance
                    .access_password
                    .clone()
                    .unwrap_or(config.password_hash),
                instance.access_password.is_none(),
                instance.session_duration_secs(),
            )),
            connections: Connections::default(),
            tickets: Mutex::new(HashMap::new()),
            settings: RwLock::new(settings),
            settings_updates: Mutex::new(()),
            prices,
            usage,
            routes: Mutex::new(vec![]),
            opened_release: Mutex::new(None),
            root,
            instance: instance.clone(),
            fixture,
        });
        let (stop, rx) = watch::channel(false);
        let release_updates = crate::release::subscribe();
        let price_updates = g.prices.subscribe();
        let router = Router::new()
            .route("/oc/events", get(ws))
            .fallback(handle)
            .with_state(g.clone());
        let mut end = rx.clone();
        let server = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                router.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .with_graceful_shutdown(async move {
                let _ = end.changed().await;
            })
            .await;
        });
        g.attachment
            .update_settings(g.enhancement_settings().await)
            .await;
        let attach = g.attachment.clone();
        let mut tasks = vec![server];
        if !fixture {
            tasks.push(tokio::spawn(attach.run(
                instance,
                g.root.clone(),
                initial,
                rx.clone(),
            )))
        } else {
            g.attachment
                .set_status(json!({"phase":"attached"}), "attachment.status.fixture")
                .await;
        }
        // 在启动任务前订阅，保留附着事件与网页消息的原有顺序。
        let events = g.attachment.frames.subscribe();
        tasks.push(tokio::spawn(background::relay(
            g.clone(),
            events,
            rx.clone(),
        )));
        tasks.push(tokio::spawn(background::sweep(g.clone(), rx.clone())));
        tasks.push(tokio::spawn(background::sync_enhancements(
            g.clone(),
            price_updates,
            release_updates,
            rx,
        )));
        Ok(Running {
            gateway: g,
            stop,
            tasks,
        })
    }
    // 记录只保存调度元数据；新连接可恢复同一轮的显示，不重放任务。
    async fn publish_route(&self, record: Value) {
        if !["hostId", "threadId", "turnId", "model", "effort"]
            .iter()
            .all(|key| record[*key].is_string())
        {
            return;
        }
        let mut routes = self.routes.lock().await;
        routes.retain(|old| {
            !(old["hostId"] == record["hostId"]
                && old["threadId"] == record["threadId"]
                && old["turnId"] == record["turnId"])
        });
        routes.push(record.clone());
        if routes.len() > 1000 {
            routes.remove(0);
        }
        drop(routes);
        self.attachment.route(&record).await;
        let wire = json!({"op":"route","value":record}).to_string();
        for peer in self.connections.peers.lock().await.values_mut() {
            peer.deliver(&wire);
        }
    }
    pub async fn update_settings(&self, settings: Value) {
        *self.settings.write().await = settings;
        self.publish_settings().await;
    }
    pub(super) async fn locale(&self) -> crate::locale::Locale {
        let settings = self.settings.read().await;
        crate::locale::Locale::from_tag(settings["locale"].as_str().unwrap_or_default())
    }
    // 点击记录随实例网关释放，重连和刷新沿用本次运行的状态。
    async fn mark_release_opened(&self, version: &str) {
        if crate::release::available().as_deref() == Some(version) {
            *self.opened_release.lock().await = Some(version.to_owned());
            self.publish_settings().await;
        }
    }

    // 价格快照随增强设置分发，存储仍由 Token 模块管理。
    async fn enhancement_settings(&self) -> Value {
        let mut settings = self.settings.read().await.clone();
        let opened = self.opened_release.lock().await;
        let pending = crate::release::available().filter(|v| opened.as_ref() != Some(v));
        settings["pendingRelease"] = json!(pending);
        if settings["enhancements"]["tokenUsage"] == true {
            if let Some(prices) = self.prices.snapshot() {
                settings["tokenPrices"] = json!(&*prices);
            }
        }
        settings
    }
    async fn publish_settings(&self) {
        let _update = self.settings_updates.lock().await;
        let settings = self.enhancement_settings().await;
        self.attachment.update_settings(settings.clone()).await;
        let wire = json!({"op":"settings","value":settings}).to_string();
        for peer in self.connections.peers.lock().await.values_mut() {
            peer.deliver(&wire);
        }
    }
    async fn native(&self, frame: Value) -> Result<Value> {
        self.native_at(frame, None).await
    }
    async fn native_at(&self, frame: Value, runtime: Option<&str>) -> Result<Value> {
        #[cfg(test)]
        self.received.lock().await.push(frame.clone());
        if self.fixture {
            return Ok(frame.get("body").cloned().unwrap_or_else(empty));
        }
        self.attachment.send(frame, runtime).await
    }
}
#[cfg(test)]
mod tests;
