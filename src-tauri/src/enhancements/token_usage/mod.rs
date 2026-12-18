//! Token 增强的宿主入口。只返回统计数字和用于计价的模型信息。
mod context;
pub(crate) mod i18n;
mod pricing;
mod rollout;

use crate::{
    config::Instance,
    error::{err, Result},
};
pub use pricing::{PriceSnapshot, Prices};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageQuery {
    thread_id: Option<Uuid>,
    #[serde(default)]
    turn_ids: Vec<Uuid>,
    #[serde(default)]
    context_details: bool,
    #[serde(default)]
    subagent: bool,
    #[serde(default)]
    include_subagents: bool,
}

impl UsageQuery {
    pub fn setting(&self) -> &'static str {
        if self.subagent {
            "subagent"
        } else if self.context_details {
            "contextDetails"
        } else {
            "tokenUsage"
        }
    }
}

#[derive(Clone)]
pub struct UsageSource(Arc<Mutex<rollout::Rollouts>>);

impl UsageSource {
    pub fn new(instance: &Instance) -> Self {
        let home = instance.codex_home();
        Self(Arc::new(Mutex::new(rollout::Rollouts::new(home))))
    }

    pub async fn read(&self, mut query: UsageQuery) -> Result<Value> {
        query.turn_ids.truncate(64);
        if !query.subagent && !query.context_details && query.turn_ids.is_empty() {
            return Ok(json!({}));
        }
        let source = self.0.clone();
        tokio::task::spawn_blocking(move || {
            let mut source = source.lock().map_err(err)?;
            // 标题环只读取当前线程的窗口数字，不需要解析上下文分类。
            if query.subagent {
                return Ok(json!(query
                    .thread_id
                    .and_then(|id| source.window_usage(id))));
            }
            if query.context_details {
                return Ok(json!(query
                    .thread_id
                    .and_then(|id| source.context(id, query.include_subagents))));
            }
            Ok(json!(source.read(
                query.thread_id,
                &query.turn_ids,
                query.include_subagents
            )))
        })
        .await
        .map_err(err)?
    }
}
