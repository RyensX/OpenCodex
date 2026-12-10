//! 每个网关独立调度，同账号的实例共用本轮领取记录。
use super::Gateway;
use crate::{auth::now, error::Result, locale::Locale};
use serde_json::json;
use std::{
    collections::HashMap,
    sync::{Arc, LazyLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::{
    sync::{watch, Mutex},
    time::Instant,
};

const HOUR: Duration = Duration::from_secs(3600);
static CLAIMS: LazyLock<Mutex<HashMap<String, Instant>>> = LazyLock::new(Mutex::default);

pub(super) async fn run(g: Arc<Gateway>, mut stop: watch::Receiver<bool>) {
    let checks = async {
        loop {
            if g.settings.read().await["enhancements"]["autoReset"] != true
                || g.attachment.live.read().await.is_none()
            {
                g.reset_changed.notified().await;
                continue;
            }
            // 固定本轮截止时间，避免把请求耗时累加到下一次检查。
            let next = Instant::now() + HOUR;
            let deadline = (SystemTime::now() + HOUR)
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_millis();
            match check(&g, next, deadline).await {
                Ok(None) => {}
                Ok(Some("reset")) => log(&g, "重置成功", "Reset successful").await,
                Ok(Some("already_redeemed")) => log(&g, "卡已使用", "Already redeemed").await,
                Ok(Some(_)) => log(&g, "使用失败", "Redemption failed").await,
                Err(_) => log(&g, "请求失败", "Request failed").await,
            }
            tokio::select! {
                _ = tokio::time::sleep_until(next) => {},
                _ = g.reset_changed.notified() => {},
            }
        }
    };
    tokio::select! {
        _ = stop.changed() => {},
        _ = checks => {},
    }
}

async fn check(g: &Gateway, next: Instant, deadline: u128) -> Result<Option<&'static str>> {
    let Some(live) = g.attachment.live.read().await.clone() else {
        return Ok(None);
    };
    let card = live
        .cdp
        .eval(
            format!("globalThis.__ocEnhancements.autoReset.candidate({deadline})"),
            live.main,
        )
        .await?;
    if card.is_null() {
        return Ok(None);
    }
    let Some(account) = card["account"].as_str() else {
        return Ok(Some("invalid"));
    };
    // 查询期间用户可能已关闭开关，或宿主已重新附着。
    if g.settings.read().await["enhancements"]["autoReset"] != true
        || !g
            .attachment
            .live
            .read()
            .await
            .as_ref()
            .is_some_and(|current| Arc::ptr_eq(current, &live))
    {
        return Ok(None);
    }
    {
        let mut claims = CLAIMS.lock().await;
        let current = Instant::now();
        claims.retain(|_, expiration| *expiration > current);
        if claims.contains_key(account) {
            return Ok(None);
        }
        claims.insert(account.to_owned(), next);
    }
    let id = &card["id"];
    let result = live
        .cdp
        .eval(
            format!("globalThis.__ocEnhancements.autoReset.consume({id})"),
            live.main,
        )
        .await?;
    Ok(Some(match result.as_str() {
        Some("reset") => "reset",
        Some("already_redeemed") => "already_redeemed",
        _ => "failed",
    }))
}

async fn log(g: &Gateway, zh: &str, en: &str) {
    let mut logs = g.attachment.diagnostics.write().await;
    logs.push(json!({
        "time":now(),
        "message":format!("{} 自动重置 · {zh}", g.instance.display_name(Locale::Chinese)),
        "messageEn":format!("{} Auto reset · {en}", g.instance.display_name(Locale::English))
    }));
    if logs.len() > 200 {
        logs.remove(0);
    }
}
