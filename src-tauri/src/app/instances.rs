//! 实例网关生命周期；保持原有启停顺序和锁范围。
use super::actions::instance_id;
use super::{AppState, RuntimeEntry};
use crate::{
    auth,
    config::{self},
    error::{err, Error, Result},
    gateway, launch_log,
    locale::Locale,
    process,
};
use serde_json::{json, Value};
use std::{path::PathBuf, time::Instant};
impl AppState {
    pub(super) async fn stop_instance(&self, id: &str) {
        let entry = self.running.lock().await.remove(id);
        if self.running.lock().await.is_empty() {
            let mut clock = self.uptime.lock().await;
            clock.1 = None;
            clock.0 = std::time::Duration::ZERO;
        }
        if let Some(entry) = entry {
            super::instance_changed(id);
            self.collect_diagnostics(&entry).await;
            entry.service.stop().await;
            let stopped = |locale: Locale| {
                locale
                    .format("launcher.logs.webServiceStopped", &[("id", id)])
                    .into_owned()
            };
            self.log(stopped(Locale::Chinese), stopped(Locale::English))
                .await;
        }
    }
    pub async fn stop_all(&self) {
        let entries = std::mem::take(&mut *self.running.lock().await);
        *self.uptime.lock().await = (std::time::Duration::ZERO, None);
        for (_, entry) in entries {
            entry.service.stop().await;
        }
    }
    pub(super) async fn connect(&self, id: &str) -> Result<()> {
        self.connect_with(id, false, None).await
    }
    pub(super) async fn connect_with(
        &self,
        id: &str,
        fixture: bool,
        launch: Option<(u16, Option<process::Process>)>,
    ) -> Result<()> {
        if self.running.lock().await.contains_key(id) {
            return Ok(());
        }
        let (root, config, mut instance) = {
            let store = self.store.lock().await;
            (
                store.root.clone(),
                store.config.clone(),
                store.instance(id)?,
            )
        };
        // 重启期间客户端可能被替换；复用进程时使用它实际公布的端口。
        let initial = if let Some((port, process)) = launch {
            instance.port = port;
            process
        } else if !fixture {
            launch_log::begin(&instance);
            let process = process::find(&instance)?;
            if let Some(port) = process.as_ref().and_then(|p| p.port) {
                instance.port = port;
            }
            process
        } else {
            None
        };
        let started = |locale: Locale| {
            locale
                .format(
                    "launcher.logs.webServiceStarted",
                    &[("name", instance.display_name(locale))],
                )
                .into_owned()
        };
        let (started_zh, started_en) = (started(Locale::Chinese), started(Locale::English));
        // 在网关成功日志之前写入进程诊断，保留同一秒内的操作顺序。
        launch_log::record(|| {
            let host = if instance.lan { "0.0.0.0" } else { "127.0.0.1" };
            let addr = format!("{host}:{}", instance.web_port);
            (
                format!("正在监听 Web 地址 {addr}，CDP 端口 {}", instance.port),
                format!("Binding Web address {addr}, CDP port {}", instance.port),
            )
        });
        let entries = launch_log::take();
        if !entries.is_empty() {
            self.append_logs(entries).await;
        }
        let service = gateway::Gateway::start_with_process(
            root,
            config,
            instance,
            fixture,
            self.prices.clone(),
            initial,
        )
        .await
        .inspect_err(|_| {
            launch_log::failure(|| ("启动 Web 服务".into(), "Starting Web service".into()))
        })?;
        // 首个实例启动时继续累计；最后一个断开时暂停。
        {
            let mut clock = self.uptime.lock().await;
            if clock.1.is_none() {
                clock.1 = Some(Instant::now());
            }
        }
        self.running.lock().await.insert(
            id.into(),
            RuntimeEntry {
                service,
                started: Instant::now(),
                started_at: auth::now(),
            },
        );
        super::instance_changed(id);
        self.log(started_zh, started_en).await;
        Ok(())
    }
    pub(super) async fn restart_active(&self) -> Result<()> {
        let ids: Vec<_> = self.running.lock().await.keys().cloned().collect();
        let locale = self.locale().await;
        let mut errors = vec![];
        for id in ids {
            self.stop_instance(&id).await;
            if let Err(e) = self.connect(&id).await {
                errors.push(format!("{id}: {}", e.localized(locale)));
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(err(errors.join(
                locale.text("launcher.instances.errors.restartSeparator"),
            )))
        }
    }
    pub(super) async fn disconnect(&self, p: &Value) -> Result<Option<Value>> {
        let id = instance_id(p)?;
        let (instance, locale) = {
            let store = self.store.lock().await;
            (store.instance(id)?, store.config.language.resolve())
        };
        // 自定义实例停止会退出本地进程，确认前保持网关及连接会话原状。
        if instance.kind == "custom" {
            let title = locale.text("launcher.instances.stop.title");
            let message = locale.format(
                "launcher.instances.stop.confirmation",
                &[("name", instance.display_name(locale))],
            );
            let confirmation =
                json!({"title":title,"message":message,"label":title,"tone":"destructive"});
            if p["confirmation"] != confirmation {
                return Ok(Some(json!({"confirmation":confirmation})));
            }
        }
        // 用户已确认断开，先撤销网关及重连任务，再退出对应的自定义客户端。
        self.stop_instance(id).await;
        process::stop_custom(&instance).await?;

        Ok(None)
    }
    pub(super) async fn remove(&self, p: &Value) -> Result<()> {
        let id = instance_id(p)?;
        if id == config::DEFAULT_INSTANCE_ID {
            return Err(Error::message(
                "launcher.instances.errors.cannotRemoveDefault",
            ));
        }
        if self.running.lock().await.contains_key(id) {
            return Err(Error::message(
                "launcher.instances.errors.stopBeforeRemoving",
            ));
        }
        let mut store = self.store.lock().await;
        let instance = store.instance(id)?;
        if p["deleteData"].as_bool() == Some(true) {
            if process::find(&instance)?.is_some() {
                return Err(Error::message(
                    "launcher.instances.errors.quitBeforeDeletingData",
                ));
            }
            store.validate()?;
            // 只删除实例的 profile/home；拒绝目录链接，避免触及项目或其他实例。
            let root = std::fs::canonicalize(&store.root).map_err(err)?;
            let base = root.join("instances").join(id);
            let mut paths = vec![];
            for path in [
                PathBuf::from(&instance.profile),
                PathBuf::from(&instance.home),
            ] {
                match std::fs::symlink_metadata(&path) {
                    Ok(meta) => {
                        let actual = std::fs::canonicalize(&path).map_err(err)?;
                        if meta.file_type().is_symlink()
                            || actual.parent() != Some(base.as_path())
                            || !meta.is_dir()
                        {
                            return Err(Error::message(
                                "launcher.instances.errors.unsafeDataDirectory",
                            ));
                        }
                        paths.push(path);
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(e) => return Err(err(e)),
                }
            }
            for path in paths {
                std::fs::remove_dir_all(&path).map_err(|error| {
                    Error::with_values(
                        "launcher.instances.errors.deleteDataFailed",
                        [
                            ("path", path.display().to_string()),
                            ("detail", error.to_string()),
                        ],
                    )
                })?;
            }
        }
        store.remove(id)?;

        Ok(())
    }
    pub(super) async fn launch(&self, p: &Value) -> Result<Option<Value>> {
        let id = instance_id(p)?;
        let (instance, locale) = {
            let store = self.store.lock().await;
            (store.instance(id)?, store.config.language.resolve())
        };
        launch_log::begin(&instance);
        let launch = if let Some(existing) = process::find(&instance)? {
            if let Some(port) = existing.port {
                (port, Some(existing))
            } else {
                // 进程身份随确认数据返回；确认期间发生变化时重新展示，避免重启其他进程。
                let title = locale.text("launcher.instances.restartAndConnect");
                let message = locale.format(
                    "launcher.instances.restart.confirmation",
                    &[("name", instance.display_name(locale))],
                );
                let confirmation = json!({"title":title,"message":message,"label":title,"tone":"warning","process":existing});
                if p["confirmation"] != confirmation {
                    return Ok(Some(json!({"confirmation":confirmation})));
                }
                self.stop_instance(id).await;
                (process::restart(&instance, existing).await?, None)
            }
        } else {
            process::launch(&instance)?;
            (instance.port, None)
        };
        // 首次接入复用刚匹配的进程，冷启动和后续重试重新检查进程。
        self.connect_with(id, false, Some(launch)).await?;

        Ok(None)
    }
}
