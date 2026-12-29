//! 配置操作只协调保存和网关更新，持久化细节归 Store 管理。
use super::actions::instance_id;
use super::AppState;
use crate::{
    config::{self},
    error::{err, Error, Result},
};
use serde_json::Value;
impl AppState {
    pub(super) async fn add(&self, p: &Value) -> Result<()> {
        let password = p["password"]
            .as_str()
            .filter(|value| !value.is_empty())
            .map(config::instance_password_hash)
            .transpose()?;
        let mut store = self.store.lock().await;
        let port = |key: &str| p[key].as_u64().map(u16::try_from).transpose().map_err(err);
        let default_name = store
            .config
            .language
            .resolve()
            .text("launcher.instances.newName");
        store.add(
            p["name"].as_str().unwrap_or(default_name).into(),
            p["description"].as_str().unwrap_or_default().into(),
            port("port")?,
            port("webPort")?,
            p["executable"].as_str().unwrap_or_default().into(),
            password,
            p.get("sessionDurationHours")
                .map(|hours| serde_json::from_value(hours.clone()))
                .transpose()
                .map_err(err)?
                .unwrap_or_else(config::default_session_duration_hours),
        )?;

        Ok(())
    }
    pub(super) async fn edit(&self, p: &Value) -> Result<()> {
        let id = instance_id(p)?;
        let was_running = self.running.lock().await.contains_key(id);
        // 运行中切换到开放时，允许同时设置首次访问密码。
        let address_only = p.as_object().is_some_and(|fields| {
            fields.len() == 2
                && fields.contains_key("id")
                && (fields.get("lan").is_some_and(Value::is_boolean)
                    || fields.get("lanAddress").is_some_and(Value::is_string))
        });
        let enable_lan = p["lan"] == true
            && p["password"].is_string()
            && p.as_object().is_some_and(|fields| fields.len() == 3);
        if was_running && !address_only && !enable_lan {
            return Err(Error::message(
                "launcher.instances.errors.stopBeforeEditing",
            ));
        }
        let changed = {
            let mut store = self.store.lock().await;
            store.edit(id, p)?
        };
        if was_running && changed {
            self.stop_instance(id).await;
            self.connect(id).await?;
        }

        Ok(())
    }
    pub(super) async fn save(&self, p: &Value) -> Result<()> {
        let (restart, settings) = {
            let mut store = self.store.lock().await;
            (store.save(p)?, store.config.runtime_settings())
        };
        self.prices
            .set_enabled(settings["enhancements"]["tokenUsage"] == true);
        if restart {
            self.restart_active().await?;
        } else {
            for entry in self.running.lock().await.values() {
                entry
                    .service
                    .gateway
                    .update_settings(settings.clone())
                    .await;
            }
        }

        Ok(())
    }
}
