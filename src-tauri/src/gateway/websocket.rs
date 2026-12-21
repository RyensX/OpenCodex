//! WebSocket 调度：控制帧串行提交，invoke 并发等待回调。
use super::{
    connections::Resume,
    http::{client, error_response, origin, query},
    Gateway,
};
use crate::auth::{now, Session};
use axum::{
    extract::{
        ws::{CloseFrame, Message, WebSocket},
        ConnectInfo, State, WebSocketUpgrade,
    },
    http::HeaderMap,
    response::{IntoResponse, Response},
};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::{io::Read, net::SocketAddr, sync::Arc};
use tokio::sync::mpsc;
use uuid::Uuid;

const MAX_MESSAGE: usize = 32 * 1024 * 1024;
const GZIP_THRESHOLD: usize = 1024;

// 历史队列保留原始 JSON，只有写出时才按本次连接的能力编码
async fn encode(message: Message) -> Message {
    let Message::Text(ref text) = message else {
        return message;
    };
    if !(GZIP_THRESHOLD..=MAX_MESSAGE).contains(&text.len()) {
        return message;
    }
    let source = text.clone();
    match tokio::task::spawn_blocking(move || crate::encoding::gzip_if_smaller(source.as_bytes()))
        .await
    {
        Ok(Some(bytes)) => Message::Binary(bytes),
        _ => message,
    }
}

// 一个二进制消息只允许一个完整的 gzip 流，原文与传输消息使用同一大小限制
fn decode(data: &[u8], limit: usize) -> Option<String> {
    let mut decoder = flate2::bufread::GzDecoder::new(data);
    let mut text = String::new();
    decoder
        .by_ref()
        .take(limit as u64 + 1)
        .read_to_string(&mut text)
        .ok()?;
    (text.len() <= limit && decoder.into_inner().is_empty()).then_some(text)
}

pub(super) async fn ws(
    ConnectInfo(address): ConnectInfo<SocketAddr>,
    State(g): State<Arc<Gateway>>,
    headers: HeaderMap,
    uri: axum::http::Uri,
    upgrade: WebSocketUpgrade,
) -> Response {
    let locale = g.locale().await;
    if !origin(&headers) {
        return error_response(403, locale.text("gateway.http.errors.originMismatch"));
    }
    let Some(session) = g.session(&headers).await else {
        return error_response(401, locale.text("gateway.auth.errors.signInRequired"));
    };
    let params = query(&uri);
    let Ok(id) = client(&params) else {
        return error_response(400, locale.text("gateway.sessions.errors.invalidClientId"));
    };
    let resume = if let Some(through) = params.get("resume") {
        let Ok(through) = through.parse() else {
            return error_response(
                400,
                locale.text("gateway.sessions.errors.invalidResumeSequence"),
            );
        };
        let runtime = match g.attachment.live.read().await.as_ref() {
            Some(live) => live.marker.clone(),
            None if g.fixture => "fixture".into(),
            None => return error_response(503, locale.text("attachment.errors.hostDisconnected")),
        };
        Some(Resume {
            gzip: params.get("codec").is_some_and(|codec| codec == "gzip1"),
            generation: params
                .get("generation")
                .and_then(|id| Uuid::parse_str(id).ok()),
            through,
            runtime,
        })
    } else {
        None
    };
    if g.claim(&id, &session).await.is_err() {
        if resume.is_some() {
            // 浏览器看不到 WebSocket 升级的 HTTP 状态，用关闭码请求分配新的网页身份。
            return upgrade
                .on_upgrade(|mut socket| async move {
                    let _ = socket.send(Message::Close(Some(unavailable()))).await;
                })
                .into_response();
        }
        return error_response(
            403,
            locale.text("gateway.sessions.errors.clientIdUnavailable"),
        );
    }
    // 单帧和完整消息共用上限，避免未分片的大消息被默认的 16 MiB 帧限制拒绝
    upgrade
        .max_message_size(MAX_MESSAGE)
        .max_frame_size(MAX_MESSAGE)
        .on_upgrade(move |socket| {
            connected(g, id, session, socket, address.ip().to_string(), resume)
        })
        .into_response()
}
async fn connected(
    g: Arc<Gateway>,
    id: String,
    session: Session,
    socket: WebSocket,
    address: String,
    resume: Option<Resume>,
) {
    let gzip = resume.as_ref().is_some_and(|r| r.gzip);
    let runtime = resume.as_ref().map(|resume| resume.runtime.clone());
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel();
    let Ok(generation) = g
        .register_connection(&id, &session, &tx, address, resume)
        .await
    else {
        if runtime.is_some() {
            let _ = sink.send(Message::Close(Some(unavailable()))).await;
        }
        return;
    };
    g.deliver(
        &id,
        json!({"op":"settings","value":g.enhancement_settings().await}),
    )
    .await;
    g.deliver(&id, json!({"op":"routes","value":*g.routes.lock().await}))
        .await;
    // 端口控制帧与 send/postMessage 严格按到达顺序提交；只有 invoke 并发等待回调。
    let mut requests = tokio::task::JoinSet::new();
    let mut heartbeat = tokio::time::interval_at(
        tokio::time::Instant::now() + std::time::Duration::from_secs(15),
        std::time::Duration::from_secs(15),
    );
    let mut last_seen = std::time::Instant::now();
    let mut finished = false;
    loop {
        tokio::select! {
            _ = heartbeat.tick() => {
                if last_seen.elapsed() > std::time::Duration::from_secs(45) { break; }
                if sink.send(Message::Ping(Vec::new().into())).await.is_err() { break; }
            }
            _ = requests.join_next(), if !requests.is_empty() => {}
            out = rx.recv() => {
                let Some(out) = out else { break };
                let closing = matches!(out, Message::Close(_));
                if let Message::Close(Some(frame)) = &out { finished = frame.code == 4001; }
                let out = if gzip { encode(out).await } else { out };
                if sink.send(out).await.is_err() || closing { break; }
            }
            incoming = stream.next() => {
                let Some(Ok(message)) = incoming else { break };
                last_seen = std::time::Instant::now();
                let mut frame = match message {
                    Message::Close(close) => {
                        finished = close.is_some_and(|frame| frame.code == 1000);
                        break;
                    }
                    Message::Ping(value) => {
                        if sink.send(Message::Pong(value)).await.is_err() { break; }
                        continue;
                    }
                    Message::Text(text) => {
                        if session.expires <= now() { finished = true; break; }
                        let Ok(frame) = serde_json::from_str::<Value>(&text) else { continue };
                        frame
                    }
                    Message::Binary(data) if gzip => {
                        if session.expires <= now() { finished = true; break; }
                        let decoded = tokio::task::spawn_blocking(move || {
                            let text = decode(&data, MAX_MESSAGE)?;
                            serde_json::from_str::<Value>(&text).ok().filter(Value::is_object)
                        }).await;
                        let Ok(Some(frame)) = decoded else {
                            // 解压或 JSON 解析失败时，在确认序号前关闭连接以便回退重放
                            let _ = sink.send(Message::Close(Some(CloseFrame {
                                code: 1007, reason: "Invalid gzip message".into()
                            }))).await;
                            break;
                        };
                        if session.expires <= now() { finished = true; break; }
                        frame
                    }
                    _ => continue,
                };
                if !g.receive_frame(&id, &tx, &frame).await { continue; }
                frame["client"] = json!(id);
                match frame["op"].as_str() {
                    Some("usage-active") => crate::attachment::launcher::web_active(&g.instance.id),
                    Some("release-opened") => {
                        if let Some(version) = frame["version"].as_str() {
                            g.mark_release_opened(version).await;
                        }
                    }
                    Some("route") => g.publish_route(frame["value"].clone()).await,
                    Some("ui-result") => {
                        if !g.fixture { let _ = g.attachment.answer(frame, runtime.as_deref()).await; }
                    }
                    Some("ipc") | Some("port") => {
                        let asynchronous = frame["method"] == "invoke";
                        let pending = forward(g.clone(), id.clone(), generation, runtime.clone(), frame);
                        if asynchronous { requests.spawn(pending); }
                        else { pending.await; }
                    }
                    _ => {}
                }
            }
        }
    }
    if generation.is_some() && !finished {
        // 一次网络断开不取消已接收的请求，回复会随原网页会话的历史一起恢复。
        requests.detach_all();
    } else {
        requests.abort_all();
        while requests.join_next().await.is_some() {}
    }
    g.detach_connection(&id, &tx, finished).await;
}

fn unavailable() -> CloseFrame {
    CloseFrame {
        code: 4003,
        reason: "Page session unavailable".into(),
    }
}

// 请求回复只属于发起网页；端口帧沿用单向发送语义。
async fn forward(
    g: Arc<Gateway>,
    id: String,
    generation: Option<Uuid>,
    runtime: Option<String>,
    frame: Value,
) {
    let request_id = frame["id"].clone();
    let ipc = frame["op"] == "ipc";
    let result = g.native_at(frame, runtime.as_deref()).await;
    if ipc {
        let reply = match result {
            Ok(value) => json!({"op":"reply","id":request_id,"value":value}),
            Err(error) => {
                json!({"op":"reply","id":request_id,"error":error.localized(g.locale().await)})
            }
        };
        g.reply(&id, generation, reply).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn gzip_requires_savings_and_checks_stream_boundaries() {
        let small = Message::Text("a".repeat(GZIP_THRESHOLD - 1).into());
        assert!(matches!(encode(small).await, Message::Text(_)));
        assert!(crate::encoding::gzip_if_smaller(b"abc").is_none());
        let text = "会话记录".repeat(512);
        let Message::Binary(data) = encode(Message::Text(text.clone().into())).await else {
            panic!("expected gzip");
        };
        assert_eq!(decode(&data, text.len()).unwrap(), text);
        assert!(decode(&data, text.len() - 1).is_none());
        assert!(decode(&data[..data.len() - 1], MAX_MESSAGE).is_none());
        assert!(decode(&[&data[..], &data[..]].concat(), MAX_MESSAGE).is_none());
        let invalid = crate::encoding::gzip_if_smaller(&[0xff; 4096]).unwrap();
        assert!(decode(&invalid, MAX_MESSAGE).is_none());
    }
}
