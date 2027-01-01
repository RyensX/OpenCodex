//! 网页身份、恢复握手与连接释放。
use super::Gateway;
use crate::{
    auth::{now, Session},
    error::{Error, Result},
};
use axum::{extract::ws::Message, http::HeaderMap};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use tokio::sync::{mpsc, Mutex};
use uuid::Uuid;

pub(super) type Socket = mpsc::UnboundedSender<Message>;

pub(super) struct Peer {
    pub(super) address: String,
    pub(super) owner: String,
    pub(super) expires: u64,
    pub(super) tx: Option<Socket>,
    recovery: Option<Recovery>,
    detached_until: u64,
}

// 按网页保留宿主端口和双向确认序号，WebSocket 关闭只解绑发送端。
struct Recovery {
    runtime: String,
    generation: Uuid,
    received: u64,
    sent: u64,
    bytes: usize,
    history: VecDeque<(u64, String)>,
}

impl Recovery {
    fn new(runtime: String) -> Self {
        Self {
            runtime,
            generation: Uuid::new_v4(),
            received: 0,
            sent: 0,
            bytes: 0,
            history: VecDeque::new(),
        }
    }

    fn acknowledge(&mut self, through: u64) {
        while self.history.front().is_some_and(|(seq, _)| *seq <= through) {
            self.bytes -= self.history.pop_front().unwrap().1.len();
        }
    }

    fn can_resume(&self, resume: &Resume) -> bool {
        let available = self.history.front().map_or(self.sent, |(seq, _)| seq - 1);
        (Some(self.generation) == resume.generation
            || resume.generation.is_none() && self.received == 0)
            && self.runtime == resume.runtime
            && (available..=self.sent).contains(&resume.through)
    }
}

impl Peer {
    pub(super) fn close(&self, code: u16, reason: &str) {
        if let Some(tx) = &self.tx {
            let _ = tx.send(Message::Close(Some(axum::extract::ws::CloseFrame {
                code,
                reason: reason.to_string().into(),
            })));
        }
    }

    pub(super) fn deliver(&mut self, frame: &str) {
        let wire = if let Some(recovery) = &mut self.recovery {
            recovery.sent += 1;
            let wire = format!(
                r#"{{"op":"frame","seq":{},"value":{frame}}}"#,
                recovery.sent
            );
            recovery.bytes += wire.len();
            recovery.history.push_back((recovery.sent, wire.clone()));
            // 浏览器离线时保留有限的下行数据。若断线区间超出历史窗口，下一次握手重建宿主桥接。
            while recovery.history.len() > 4096 || recovery.bytes > 64 * 1024 * 1024 {
                recovery.bytes -= recovery.history.pop_front().unwrap().1.len();
            }
            wire
        } else {
            frame.to_owned()
        };
        if let Some(tx) = &self.tx {
            let _ = tx.send(Message::Text(wire.into()));
        }
    }
}

pub(super) struct Resume {
    pub(super) gzip: bool,
    pub(super) generation: Option<Uuid>,
    pub(super) through: u64,
    pub(super) runtime: String,
}
#[derive(Default)]
pub(super) struct Connections {
    pub(super) peers: Mutex<HashMap<String, Peer>>,
    pub(super) claims: Mutex<HashMap<String, (String, u64)>>,
    pub(super) used: Mutex<HashMap<String, u64>>,
}
impl Gateway {
    // 展示真实 TCP 来源地址，按认证会话分组，避免把多个标签页误认为独立登录。
    pub async fn connections(&self) -> (usize, Vec<Value>) {
        // 同一把锁内统计在线标签页和会话，保证列表与总数一致。
        let mut count = 0;
        let peers = self.connections.peers.lock().await;
        let mut groups: HashMap<String, Value> = HashMap::new();
        for (id, peer) in peers.iter().filter(|(_, peer)| peer.tx.is_some()) {
            count += 1;
            let entry = groups
                .entry(peer.owner.clone())
                .or_insert(json!({"client":id,"address":peer.address,"tabs":0}));
            entry["tabs"] = json!(entry["tabs"].as_u64().unwrap() + 1);
        }
        (count, groups.into_values().collect())
    }
    pub async fn remove_connection(&self, client: &str) -> Result<()> {
        let owner = self
            .connections
            .peers
            .lock()
            .await
            .get(client)
            .map(|p| p.owner.clone())
            .ok_or(Error::message("gateway.sessions.errors.closed"))?;
        self.auth.lock().await.revoke(&owner);
        for peer in self
            .connections
            .peers
            .lock()
            .await
            .values()
            .filter(|p| p.owner == owner)
        {
            peer.close(4001, "Access revoked");
        }
        Ok(())
    }
    pub(super) async fn deliver(&self, id: &str, frame: Value) {
        let wire = frame.to_string();
        if let Some(peer) = self.connections.peers.lock().await.get_mut(id) {
            peer.deliver(&wire);
        }
    }
    pub(super) async fn deliver_host(&self, id: &str, runtime: Option<&str>, frame: &Value) {
        let wire = frame.to_string();
        if let Some(peer) = self.connections.peers.lock().await.get_mut(id) {
            if peer
                .recovery
                .as_ref()
                .is_none_or(|state| runtime == Some(state.runtime.as_str()))
            {
                peer.deliver(&wire);
            }
        }
    }
    pub(super) async fn reply(&self, id: &str, generation: Option<Uuid>, frame: Value) {
        let wire = frame.to_string();
        if let Some(peer) = self.connections.peers.lock().await.get_mut(id) {
            if peer.recovery.as_ref().map(|state| state.generation) == generation {
                peer.deliver(&wire);
            }
        }
    }
    pub(super) async fn close_all(&self, code: u16, reason: &str) {
        for peer in self.connections.peers.lock().await.values() {
            peer.close(code, reason);
        }
    }
    pub(super) async fn invalidate_host_stream(&self) {
        for peer in self.connections.peers.lock().await.values_mut() {
            if let Some(recovery) = &mut peer.recovery {
                recovery.runtime.clear();
            }
            peer.close(1012, "Event stream interrupted");
        }
    }
    // Cookie 不按端口隔离，因此必须使用每个实例独有的名称。
    pub(super) fn cookie_name(&self) -> String {
        format!("oc_session_{}", self.instance.id)
    }
    pub(super) async fn session(&self, headers: &HeaderMap) -> Option<Session> {
        self.auth.lock().await.get(
            headers
                .get("cookie")
                .and_then(|v| v.to_str().ok())
                .unwrap_or(""),
            &self.cookie_name(),
        )
    }
    pub(super) async fn claim(&self, id: &str, session: &Session) -> Result<()> {
        let mut claims = self.connections.claims.lock().await;
        let peers = self.connections.peers.lock().await;
        if self.connections.used.lock().await.contains_key(id) && !peers.contains_key(id) {
            return Err(Error::message("gateway.sessions.errors.identityEnded"));
        }
        if peers.get(id).is_some_and(|p| p.owner != session.owner)
            || claims
                .get(id)
                .is_some_and(|(owner, _)| owner != &session.owner)
        {
            return Err(Error::message("gateway.sessions.errors.ownerMismatch"));
        }
        if !peers.contains_key(id) {
            claims.insert(id.into(), (session.owner.clone(), now() + 15));
        }
        Ok(())
    }
    pub(super) async fn active(&self, id: &str, session: &Session) -> Result<()> {
        if self
            .connections
            .peers
            .lock()
            .await
            .get(id)
            .is_some_and(|p| p.owner == session.owner && p.tx.is_some())
        {
            Ok(())
        } else {
            Err(Error::message(
                "gateway.sessions.errors.activeConnectionRequired",
            ))
        }
    }
    // 在同一把锁下接回旧网页，确保旧连接的关闭回调不会解绑新连接。
    pub(super) async fn register_connection(
        &self,
        id: &str,
        session: &Session,
        tx: &Socket,
        address: String,
        resume: Option<Resume>,
    ) -> Result<Option<Uuid>> {
        {
            // 升级请求可能与管理员撤销并发，入表前再次确认会话有效。
            let auth = self.auth.lock().await;
            if !auth
                .sessions
                .values()
                .any(|s| s.owner == session.owner && s.expires > now())
            {
                return Err(Error::message("gateway.auth.errors.sessionExpired"));
            }
            let mut claims = self.connections.claims.lock().await;
            let mut peers = self.connections.peers.lock().await;
            let mut used = self.connections.used.lock().await;
            // 压缩能力属于当前连接，恢复时按新握手重新协商
            let gzip = resume.as_ref().is_some_and(|r| r.gzip);
            let peer = if let Some(peer) = peers.get_mut(id) {
                let (Some(state), Some(resume)) = (&mut peer.recovery, resume) else {
                    return Err(Error::message(
                        "gateway.sessions.errors.identityUnavailable",
                    ));
                };
                if peer.owner != session.owner {
                    return Err(Error::message("gateway.sessions.errors.ownerMismatch"));
                }
                if !state.can_resume(&resume) {
                    return Err(Error::message("gateway.sessions.errors.reconnectRequired"));
                }
                state.acknowledge(resume.through);
                peer.close(4000, "Connection replaced");
                peer.tx = Some(tx.clone());
                peer.address = address;
                peer
            } else {
                if used.contains_key(id)
                    || claims
                        .get(id)
                        .is_some_and(|(owner, _)| owner != &session.owner)
                {
                    return Err(Error::message(
                        "gateway.sessions.errors.identityUnavailable",
                    ));
                }
                peers.entry(id.into()).or_insert_with(|| Peer {
                    address,
                    owner: session.owner.clone(),
                    expires: session.expires,
                    tx: Some(tx.clone()),
                    recovery: resume.map(|resume| Recovery::new(resume.runtime)),
                    detached_until: 0,
                })
            };
            claims.remove(id);
            used.insert(id.into(), session.expires + 120);
            if let Some(recovery) = &peer.recovery {
                // 在同一把锁内固定补发终点，后续实时消息不计入本轮同步。
                let mut ready = json!({
                    "op": "session", "generation": recovery.generation,
                    "ack": recovery.received, "replayThrough": recovery.sent
                });
                if gzip {
                    ready["codec"] = json!("gzip1");
                }
                let _ = tx.send(Message::Text(ready.to_string().into()));
                for (_, wire) in &recovery.history {
                    let _ = tx.send(Message::Text(wire.clone().into()));
                }
            }
            // 新建和恢复标签页都会改变列表中的连接数。
            crate::app::instance_changed(&self.instance.id);
            Ok(peer.recovery.as_ref().map(|state| state.generation))
        }
    }

    pub(super) async fn receive_frame(&self, id: &str, tx: &Socket, frame: &Value) -> bool {
        let mut peers = self.connections.peers.lock().await;
        let Some(peer) = peers.get_mut(id).filter(|peer| {
            peer.tx
                .as_ref()
                .is_some_and(|current| current.same_channel(tx))
        }) else {
            return false;
        };
        let Some(recovery) = &mut peer.recovery else {
            return true;
        };
        if let Some(ack) = frame["ack"].as_u64().filter(|ack| *ack <= recovery.sent) {
            recovery.acknowledge(ack);
        }
        let Some(seq) = frame["seq"].as_u64() else {
            return false;
        };
        let accept = seq == recovery.received + 1;
        if accept {
            recovery.received = seq;
        }
        let _ = tx.send(Message::Text(
            json!({"op":"ack","ack":recovery.received})
                .to_string()
                .into(),
        ));
        accept
    }

    pub(super) async fn detach_connection(&self, id: &str, tx: &Socket, finished: bool) {
        let mut peers = self.connections.peers.lock().await;
        let Some(peer) = peers.get_mut(id).filter(|peer| {
            peer.tx
                .as_ref()
                .is_some_and(|current| current.same_channel(tx))
        }) else {
            return;
        };
        // 读取快照会等待 peers 锁释放，看到本次断开后的结果。
        crate::app::instance_changed(&self.instance.id);
        if !finished && peer.recovery.is_some() {
            peer.tx = None;
            peer.detached_until = now() + 300;
            return;
        }
        peers.remove(id);
        drop(peers);
        self.release_connection(id).await;
    }

    pub(super) async fn sweep_connections(&self) {
        let now = now();
        let mut peers = self.connections.peers.lock().await;
        let mut expired = Vec::new();
        peers.retain(|id, peer| {
            if peer.tx.is_some() {
                if peer.expires <= now {
                    peer.close(4001, "Session expired");
                }
                true
            } else if peer.detached_until <= now || peer.expires <= now {
                expired.push(id.clone());
                false
            } else {
                true
            }
        });
        drop(peers);
        for id in expired {
            self.release_connection(&id).await;
        }
    }

    // 确认网页退出或恢复窗口过期后，才清理宿主端口和下载票据。
    async fn release_connection(&self, id: &str) {
        self.tickets.lock().await.retain(|_, t| t.client != id);
        let _ = self.native(json!({"op":"release","client":id})).await;
    }
}
