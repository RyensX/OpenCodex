use crate::error::{err, Error, Result};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
};
use tokio::sync::{broadcast, mpsc, oneshot, Mutex};
use tokio_tungstenite::{connect_async_with_config, tungstenite::protocol::WebSocketConfig};

#[derive(Clone)]
pub struct Cdp {
    tx: mpsc::UnboundedSender<tokio_tungstenite::tungstenite::Message>,
    pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value>>>>>,
    sequence: Arc<AtomicU64>,
    pub events: broadcast::Sender<Arc<Value>>,
    pub contexts: Arc<Mutex<HashMap<i64, Value>>>,
    pub scripts: Arc<Mutex<Vec<Value>>>,
}
impl Cdp {
    pub async fn connect(url: &str) -> Result<Self> {
        // CDP 将整个资源编码为 Base64 后单帧返回，帧上限与默认消息上限保持一致。
        let config = WebSocketConfig::default().max_frame_size(Some(64 * 1024 * 1024));
        let (ws, _) = connect_async_with_config(url, Some(config), false)
            .await
            .map_err(err)?;
        let (mut sink, mut stream) = ws.split();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let (events, _) = broadcast::channel(4096);
        let c = Self {
            tx,
            pending: Arc::new(Mutex::new(HashMap::new())),
            sequence: Arc::new(AtomicU64::new(0)),
            events,
            contexts: Arc::new(Mutex::new(HashMap::new())),
            scripts: Arc::new(Mutex::new(vec![])),
        };
        tokio::spawn(async move {
            while let Some(m) = rx.recv().await {
                let closing = m.is_close();
                if sink.send(m).await.is_err() || closing {
                    break;
                }
            }
        });
        let reader = c.clone();
        tokio::spawn(async move {
            while let Some(frame) = stream.next().await {
                let m = match frame {
                    Ok(message) => message,
                    Err(error) => {
                        eprintln!("OpenCodex CDP read: {error}");
                        break;
                    }
                };
                let Ok(text) = m.to_text() else { continue };
                let Ok(mut v) = serde_json::from_str::<Value>(text) else {
                    continue;
                };
                if let Some(id) = v["id"].as_u64() {
                    if let Some(ch) = reader.pending.lock().await.remove(&id) {
                        let result = if v.get("error").is_some() {
                            Err(err(&v["error"]))
                        } else {
                            Ok(v.get_mut("result").map(Value::take).unwrap_or_default())
                        };
                        let _ = ch.send(result);
                    }
                    continue;
                }
                match v["method"].as_str().unwrap_or("") {
                    "Runtime.executionContextCreated" => {
                        if let Some(id) = v["params"]["context"]["id"].as_i64() {
                            reader
                                .contexts
                                .lock()
                                .await
                                .insert(id, v["params"]["context"].clone());
                        }
                    }
                    "Runtime.executionContextDestroyed" => {
                        reader
                            .contexts
                            .lock()
                            .await
                            .remove(&v["params"]["executionContextId"].as_i64().unwrap_or(0));
                    }
                    "Runtime.executionContextsCleared" => {
                        reader.contexts.lock().await.clear();
                    }
                    "Debugger.scriptParsed" => {
                        reader.scripts.lock().await.push(v["params"].clone())
                    }
                    _ => {}
                }
                let _ = reader.events.send(Arc::new(v));
            }
            for (_, ch) in reader.pending.lock().await.drain() {
                let _ = ch.send(Err(Error::message("cdp.errors.disconnected")));
            }
            let _ = reader.events.send(Arc::new(json!({"method":"closed"})));
        });
        if let Err(error) = c.call("Runtime.enable", json!({})).await {
            c.close();
            return Err(error);
        }
        Ok(c)
    }
    pub async fn call(&self, method: &str, params: Value) -> Result<Value> {
        let id = self.sequence.fetch_add(1, Ordering::Relaxed) + 1;
        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(id, tx);
        if self
            .tx
            .send(tokio_tungstenite::tungstenite::Message::Text(
                json!({"id":id,"method":method,"params":params})
                    .to_string()
                    .into(),
            ))
            .is_err()
        {
            self.pending.lock().await.remove(&id);
            return Err(Error::message("cdp.errors.closed"));
        }
        let result = tokio::time::timeout(std::time::Duration::from_secs(30), rx).await;
        self.pending.lock().await.remove(&id);
        result
            .map_err(|_| Error::message("cdp.errors.requestTimeout"))?
            .map_err(err)?
    }
    pub async fn eval(&self, expression: String, context: i64) -> Result<Value> {
        value(self.call("Runtime.evaluate",json!({"expression":expression,"contextId":context,"awaitPromise":true,"returnByValue":true})).await?)
    }
    pub fn close(&self) {
        let _ = self
            .tx
            .send(tokio_tungstenite::tungstenite::Message::Close(None));
    }
}
pub fn value(mut v: Value) -> Result<Value> {
    if v.get("exceptionDetails").is_some() {
        return Err(err(&v["exceptionDetails"]));
    }
    // 消费响应所有权，不深拷贝资源正文或同步快照。
    Ok(v.get_mut("result")
        .and_then(|r| r.get_mut("value"))
        .map(Value::take)
        .unwrap_or_default())
}
pub fn wrapper(source: &str) -> Option<Value> {
    let re = regex::Regex::new(r"^\s*\(\s*function(?:\s+\w+)?\s*\(([^)]*)\)\s*\{").ok()?;
    let m = re.captures(source)?;
    let names: Vec<_> = m[1].split(',').map(str::trim).collect();
    if !["module", "exports", "require", "process"]
        .iter()
        .all(|x| names.contains(x))
    {
        return None;
    }
    let ident = regex::Regex::new(r"^[\w$]+$").ok()?;
    if !names.iter().all(|x| ident.is_match(x)) {
        return None;
    }
    Some(json!({"source":source,"names":names}))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preload_capabilities() {
        assert!(wrapper("(function(require,process,module,exports){})").is_some());
        assert!(wrapper("function arbitrary(){}").is_none());
    }
}
