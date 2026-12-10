//! 实例规则复制，保留确认、重新检查与原子替换的原有顺序。
use super::actions::instance_id;
use super::AppState;
use crate::{
    error::{err, Error, Result},
    locale::Locale,
};
use serde_json::{json, Value};
use std::path::PathBuf;
use tauri::Manager;
impl AppState {
    pub(super) async fn reuse_rules(
        &self,
        p: &Value,
        app: &tauri::AppHandle,
    ) -> Result<Option<Value>> {
        let id = instance_id(p)?;
        if self.running.lock().await.contains_key(id) {
            return Err(Error::message("launcher.rules.errors.stopBeforeCopying"));
        }
        let (instance, locale) = {
            let store = self.store.lock().await;
            (store.instance(id)?, store.config.language.resolve())
        };
        if instance.kind != "custom" {
            return Err(Error::message("launcher.rules.errors.customInstancesOnly"));
        }
        let source = app.path().home_dir().map_err(err)?.join(".codex/AGENTS.md");
        let target = PathBuf::from(&instance.home).join("AGENTS.md");
        let content = std::fs::read(&source).map_err(|error| {
            Error::with_values(
                "launcher.rules.errors.readSource",
                [
                    ("path", source.display().to_string()),
                    ("detail", error.to_string()),
                ],
            )
        })?;
        let exists = target.exists();
        let mut message = locale
            .format(
                "launcher.rules.confirmation.target",
                &[("name", &instance.name)],
            )
            .into_owned();
        if exists {
            message.push_str(locale.text("launcher.rules.confirmation.existing"));
        }
        message.push_str(locale.text("launcher.rules.confirmation.oneTimeCopy"));
        message.push_str(&locale.format(
            "launcher.rules.confirmation.locations",
            &[
                ("source", source.to_string_lossy()),
                ("target", target.to_string_lossy()),
            ],
        ));
        if PathBuf::from(&instance.home)
            .join("AGENTS.override.md")
            .exists()
        {
            message.push_str(locale.text("launcher.rules.confirmation.override"));
        }
        let title = locale.text("launcher.rules.title");
        let label = locale.text(if exists {
            "launcher.rules.replace"
        } else {
            "launcher.rules.copy"
        });
        let confirmation = json!({"title":title,"message":message,"label":label,"tone":if exists {"warning"} else {"primary"}});
        if p["confirmation"] != confirmation {
            return Ok(Some(json!({"confirmation":confirmation})));
        }
        // 临时文件落盘后原子替换，覆盖只作用于目标实例，不沿目标符号链接写入其他目录。
        if !exists && target.exists() {
            return Err(Error::message("launcher.rules.errors.confirmReplace"));
        }
        std::fs::create_dir_all(&instance.home).map_err(err)?;
        let temporary =
            PathBuf::from(&instance.home).join(format!(".AGENTS-{}.tmp", uuid::Uuid::new_v4()));
        std::fs::write(&temporary, content).map_err(err)?;
        if let Err(error) = std::fs::rename(&temporary, &target) {
            let _ = std::fs::remove_file(&temporary);
            return Err(err(error));
        }
        let copied = |locale: Locale| {
            locale
                .format("launcher.logs.rulesCopied", &[("name", &instance.name)])
                .into_owned()
        };
        self.log(copied(Locale::Chinese), copied(Locale::English))
            .await;

        Ok(None)
    }
}
