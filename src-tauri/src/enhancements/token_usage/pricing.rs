//! 两个用量视图共享价格表、24 小时更新和磁盘快照。
use crate::error::{err, Error, Result};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, path::PathBuf, sync::Arc, time::Duration};
use tokio::sync::{watch, Mutex};

const CATALOG: &str = "https://models.dev/api.json";
const REFRESH_INTERVAL: u64 = 24 * 60 * 60;
type Table = BTreeMap<String, Rate>;

#[derive(Clone, Deserialize, Serialize)]
struct Rate {
    input: f64,
    output: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    cache_read: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cache_write: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    long_context: Option<Box<Rate>>,
}

#[derive(Deserialize)]
struct Provider {
    #[serde(default)]
    models: BTreeMap<String, Model>,
}

#[derive(Deserialize)]
struct Model {
    cost: Option<serde_json::Value>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceSnapshot {
    pub updated_at: u64,
    rates: Table,
}

pub struct Prices {
    file: PathBuf,
    current: watch::Sender<Option<Arc<PriceSnapshot>>>,
    last_attempt: Mutex<u64>,
}

fn bundled_rates() -> Table {
    // OpenAI 公开价按模型和 @档位区分，标准价沿用原键。来源 https://developers.openai.com/api/docs/pricing/
    serde_json::from_str(include_str!("prices.json")).expect(
        crate::locale::Locale::system().text("enhancements.tokenUsage.prices.invalidBuiltIn"),
    )
}

// 磁盘快照与在线目录提供标准价，档位及长上下文单价随内置表更新。
fn merge_standard_rate(rates: &mut Table, key: String, mut cost: Rate) {
    if let Some(saved) = rates.get(&key) {
        cost.cache_read = cost.cache_read.or(saved.cache_read);
        cost.cache_write = cost.cache_write.or(saved.cache_write);
        cost.long_context = saved.long_context.clone();
    }
    rates.insert(key, cost);
}

impl Prices {
    pub fn new(root: PathBuf, enabled: bool) -> Arc<Self> {
        let file = root.join("token-usage-prices.json");
        let snapshot = enabled.then(|| Self::load(&file));
        Arc::new(Self {
            file,
            current: watch::channel(snapshot).0,
            last_attempt: Mutex::new(0),
        })
    }

    fn load(file: &std::path::Path) -> Arc<PriceSnapshot> {
        let mut snapshot = PriceSnapshot {
            updated_at: 0,
            rates: bundled_rates(),
        };
        if let Some(saved) = std::fs::read(file)
            .ok()
            .and_then(|data| serde_json::from_slice::<PriceSnapshot>(&data).ok())
        {
            snapshot.updated_at = saved.updated_at;
            for (key, cost) in saved.rates {
                if !key.contains('@') || !snapshot.rates.contains_key(&key) {
                    merge_standard_rate(&mut snapshot.rates, key, cost);
                }
            }
        }
        Arc::new(snapshot)
    }

    pub fn snapshot(&self) -> Option<Arc<PriceSnapshot>> {
        self.current.borrow().clone()
    }

    pub fn subscribe(&self) -> watch::Receiver<Option<Arc<PriceSnapshot>>> {
        self.current.subscribe()
    }

    pub fn set_enabled(&self, enabled: bool) {
        // 开关变化随设置广播，避免额外发送价格事件。关闭时释放价格表。
        if self.snapshot().is_some() != enabled {
            let next = enabled.then(|| Self::load(&self.file));
            self.current.send_if_modified(|value| {
                *value = next;
                false
            });
        }
    }

    pub async fn run(self: Arc<Self>) {
        let mut timer = tokio::time::interval(Duration::from_secs(60));
        timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            timer.tick().await;
            if self.snapshot().is_some() {
                let _ = self.refresh(false).await;
            }
        }
    }

    pub async fn refresh(&self, manual: bool) -> Result<()> {
        let Some(requested) = self.snapshot() else {
            return Ok(());
        };
        let mut last_attempt = self.last_attempt.lock().await;
        let Some(current) = self.snapshot() else {
            return Ok(());
        };
        let now = crate::auth::now();
        if !Arc::ptr_eq(&current, &requested)
            || (!manual
                && now.saturating_sub((current.updated_at / 1000).max(*last_attempt))
                    < REFRESH_INTERVAL)
        {
            return Ok(());
        }
        *last_attempt = now;
        let response = reqwest::Client::builder()
            .timeout(Duration::from_secs(25))
            .build()
            .map_err(err)?
            .get(CATALOG)
            .send()
            .await
            .map_err(err)?
            .error_for_status()
            .map_err(err)?;
        let catalog: BTreeMap<String, Provider> = response.json().await.map_err(err)?;
        // 下载期间关闭或重新启用时，旧任务不再处理这批价格。
        if !self.snapshot().is_some_and(|s| Arc::ptr_eq(&s, &current)) {
            return Ok(());
        }
        let mut rates = bundled_rates();
        let mut downloaded = 0;
        for (provider, values) in catalog {
            for (id, model) in values.models {
                if let Some(cost) = model
                    .cost
                    .and_then(|value| serde_json::from_value::<Rate>(value).ok())
                {
                    let key = format!("{provider}/{id}").to_ascii_lowercase();
                    merge_standard_rate(&mut rates, key, cost);
                    downloaded += 1;
                }
            }
        }
        if downloaded == 0 {
            return Err(Error::message(
                "enhancements.tokenUsage.prices.catalogEmpty",
            ));
        }
        let updated_at = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        let snapshot = PriceSnapshot { updated_at, rates };
        // 先保存成功快照，再通知桌面和网页清除金额缓存。
        let data = serde_json::to_vec(&snapshot).map_err(err)?;
        let pending = self.file.with_extension("tmp");
        tokio::fs::write(&pending, data).await.map_err(err)?;
        tokio::fs::rename(pending, &self.file).await.map_err(err)?;
        self.current.send_if_modified(|value| {
            if value.as_ref().is_some_and(|s| Arc::ptr_eq(s, &current)) {
                *value = Some(Arc::new(snapshot));
                return true;
            }
            false
        });
        Ok(())
    }
}
