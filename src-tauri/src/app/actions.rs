//! 应用操作协调；所有修改继续通过同一个串行操作锁。
use super::AppState;
use crate::error::{err, Error, Result};
use serde_json::{json, Value};
pub(super) fn instance_id(p: &Value) -> Result<&str> {
    p["id"]
        .as_str()
        .ok_or(Error::message("launcher.instances.errors.idRequired"))
}
impl AppState {
    pub async fn execute(
        &self,
        app: tauri::AppHandle,
        action: String,
        payload: Option<Value>,
    ) -> Result<Value> {
        // 价格下载由增强模块串行化，避免网络等待占住实例操作锁。
        if action == "refresh-token-prices" {
            self.prices.refresh(true).await?;
            return Ok(self.snapshot().await);
        }
        // 只返回可见模型的标识，缓存中的模型指令等元数据留在本机。
        if action == "cached-models" {
            let params = payload.unwrap_or_default();
            let id = instance_id(&params)?;
            let home = self.store.lock().await.instance(id)?.codex_home();
            let bytes = tokio::fs::read(home.join("models_cache.json"))
                .await
                .unwrap_or_default();
            let cache: Value = serde_json::from_slice(&bytes).unwrap_or_default();
            let models = cache["models"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|item| item["visibility"] == "list")
                // 缓存与实时目录使用相同的模型字段，保留各模型的强度顺序。
                .filter_map(|item| {
                    let model = item["slug"].as_str()?;
                    let efforts = item["supported_reasoning_levels"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|level| level["effort"].as_str())
                        .collect::<Vec<_>>();
                    Some(json!({
                        "model": model,
                        "supportedReasoningEfforts": efforts,
                        "defaultReasoningEffort": item["default_reasoning_level"]
                    }))
                })
                .collect::<Vec<_>>();
            return Ok(json!(models));
        }
        // 模型查询只读取已连接的实例，等待响应期间释放实例锁。
        if action == "list-models" {
            let params = payload.unwrap_or_default();
            let attachment = self
                .running
                .lock()
                .await
                .get(instance_id(&params)?)
                .ok_or(Error::message("launcher.instances.errors.notRunning"))?
                .service
                .gateway
                .attachment
                .clone();
            return attachment.list_models().await;
        }
        let _operation = self.operations.lock().await;
        let p = payload.unwrap_or(json!({}));
        // 操作结束后从实际状态更新托盘，覆盖设置保存时的服务重启。
        let result = self.apply(&app, &action, &p).await;
        if matches!(
            action.as_str(),
            "launch" | "connect" | "disconnect" | "add" | "edit" | "remove" | "save"
        ) {
            super::tray::refresh(&app, self).await;
        }
        result
    }

    async fn apply(&self, app: &tauri::AppHandle, action: &str, p: &Value) -> Result<Value> {
        match action {
            "launch" | "connect" => {
                // 将诊断范围限制在本次操作内，后面的状态快照也会再次查询安装路径。
                let (result, entries) = crate::launch_log::capture(async {
                    if action == "launch" {
                        self.launch(p).await
                    } else {
                        self.connect(instance_id(p)?).await?;
                        Ok(None)
                    }
                })
                .await;
                self.append_logs(entries).await;
                if let Some(result) = result? {
                    return Ok(result);
                }
            }
            "disconnect" => {
                if let Some(result) = self.disconnect(p).await? {
                    return Ok(result);
                }
            }
            "add" => self.add(p).await?,
            "edit" => self.edit(p).await?,
            "reuse-rules" => {
                if let Some(result) = self.reuse_rules(p, app).await? {
                    return Ok(result);
                }
            }
            "remove" => self.remove(p).await?,
            "save" => self.save(p).await?,
            "remove-connection" => self.remove_connection(p).await?,
            "open-source" | "open-releases" => {
                // 有更新时优先打开最新正式版，测试版无更新时打开构建对应的提交。
                use tauri_plugin_opener::OpenerExt;
                let commit_url;
                let url = if action == "open-source" {
                    "https://github.com/RyensX/OpenCodex"
                } else if p["latest"] == true {
                    "https://github.com/RyensX/OpenCodex/releases/latest"
                } else if let Some(sha) =
                    option_env!("OPENCODEX_PREVIEW_SHA").filter(|s| !s.is_empty())
                {
                    commit_url = format!("https://github.com/RyensX/OpenCodex/commit/{sha}");
                    &commit_url
                } else {
                    "https://github.com/RyensX/OpenCodex/releases"
                };
                app.opener().open_url(url, None::<&str>).map_err(err)?;
            }
            "copy-url" | "open" => {
                let id = instance_id(p)?;
                let snapshot = self.snapshot().await;
                let url = snapshot["runtimes"][id]["url"]
                    .as_str()
                    .ok_or(Error::message("launcher.instances.errors.notFound"))?
                    .to_string();
                // 确保点击时展示的地址与当前实例一致，网络变更后先刷新卡片。
                if p["url"].as_str().is_some_and(|shown| shown != url) {
                    return Err(Error::message("launcher.instances.errors.addressChanged"));
                }
                if action == "copy-url" {
                    use tauri_plugin_clipboard_manager::ClipboardExt;
                    app.clipboard().write_text(url).map_err(err)?;
                } else {
                    if !self.running.lock().await.contains_key(id) {
                        return Err(Error::message(
                            "launcher.instances.errors.webServiceStopped",
                        ));
                    }
                    use tauri_plugin_opener::OpenerExt;
                    app.opener().open_url(url, None::<&str>).map_err(err)?;
                }
            }
            _ => return Err(Error::message("launcher.actions.errors.unknownAction")),
        }
        Ok(self.snapshot().await)
    }

    pub(super) async fn remove_connection(&self, p: &Value) -> Result<()> {
        let running = self.running.lock().await;
        let entry = running
            .get(instance_id(p)?)
            .ok_or(Error::message("launcher.instances.errors.notRunning"))?;
        entry
            .service
            .gateway
            .remove_connection(
                p["client"]
                    .as_str()
                    .ok_or(Error::message("launcher.sessions.errors.selectionRequired"))?,
            )
            .await?;

        Ok(())
    }
}
