//! 迁移既有网关用例，继续覆盖认证、顺序、资源和实例隔离。
use super::http::asset_response;
use super::http::origin;
use super::*;
use crate::{
    assets::{Asset, Policy},
    auth::token,
};
use axum::http::HeaderMap;
use futures_util::{SinkExt, StreamExt};
#[tokio::test]
async fn validates_cached_representation() {
    let mut headers = HeaderMap::new();
    let resource =
        |data: &'static str| Asset::new(200, "text/css".into(), data.into(), Policy::Revalidate);
    let first = crate::encoding::negotiate(
        asset_response(resource("a"), Policy::Revalidate),
        &headers,
        false,
    )
    .await;
    assert_eq!(first.headers()["cache-control"], "private, no-cache");
    headers.insert("if-none-match", first.headers()["etag"].clone());
    assert_eq!(
        crate::encoding::negotiate(
            asset_response(resource("a"), Policy::Revalidate),
            &headers,
            false
        )
        .await
        .status(),
        304
    );
    assert_eq!(
        crate::encoding::negotiate(
            asset_response(resource("b"), Policy::Revalidate),
            &headers,
            false
        )
        .await
        .status(),
        200
    );
}
#[test]
fn validates_same_origin() {
    let mut h = HeaderMap::new();
    h.insert("host", "127.0.0.1:19448".parse().unwrap());
    h.insert("origin", "http://127.0.0.1:19448".parse().unwrap());
    assert!(origin(&h));
    h.insert("origin", "https://evil.test".parse().unwrap());
    assert!(!origin(&h));
}
#[cfg(test)]
mod integration {
    use super::*;
    use crate::config::Store;
    use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message as WsMessage};
    async fn setup() -> (PathBuf, Config, Running, String) {
        let root = std::env::temp_dir().join(format!("oc-rust-{}", token()));
        let mut store = Store::load(root.clone()).unwrap();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        store.config.port = listener.local_addr().unwrap().port();
        drop(listener);
        store.config.instances[0].web_port = store.config.port;
        store.config.password_hash = crate::config::password_hash("test-rust-password").unwrap();
        let base = format!("http://127.0.0.1:{}", store.config.port);
        let running = Gateway::start(
            root.clone(),
            store.config.clone(),
            store.instance(crate::config::DEFAULT_INSTANCE_ID).unwrap(),
            true,
            Prices::new(root.clone(), false),
        )
        .await
        .unwrap();
        (root, store.config, running, base)
    }
    async fn login(base: &str) -> String {
        let response = reqwest::Client::new()
            .post(format!("{base}/oc/login"))
            .header("Origin", base)
            .json(&json!({"password":"test-rust-password"}))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 200);
        response.headers()["set-cookie"]
            .to_str()
            .unwrap()
            .split(';')
            .next()
            .unwrap()
            .into()
    }
    type Socket = tokio_tungstenite::WebSocketStream<
        tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
    >;

    async fn connect(base: &str, cookie: &str, client_query: &str) -> Socket {
        let mut request = format!(
            "{}/oc/events?client={client_query}",
            base.replace("http:", "ws:")
        )
        .into_client_request()
        .unwrap();
        request
            .headers_mut()
            .insert("origin", base.parse().unwrap());
        request
            .headers_mut()
            .insert("cookie", cookie.parse().unwrap());
        tokio_tungstenite::connect_async(request).await.unwrap().0
    }
    async fn socket(base: &str, cookie: &str, id: &str) -> Socket {
        let mut ws = connect(base, cookie, id).await;
        ws.next().await.unwrap().unwrap();
        ws.next().await.unwrap().unwrap(); // 初始调度记录快照
        ws
    }
    async fn next_data(ws: &mut Socket) -> WsMessage {
        loop {
            let message = ws.next().await.unwrap().unwrap();
            if let WsMessage::Ping(data) = message {
                ws.send(WsMessage::Pong(data)).await.unwrap();
            } else {
                return message;
            }
        }
    }
    #[tokio::test]
    async fn gzip_round_trip_and_plain_replay() {
        use std::io::Read;
        let (root, _, running, base) = setup().await;
        let cookie = login(&base).await;
        let id = uuid::Uuid::new_v4();
        let mut ws = connect(&base, &cookie, &format!("{id}&resume=0&codec=gzip1")).await;
        let hello = next_data(&mut ws).await.into_text().unwrap();
        let hello: Value = serde_json::from_str(&hello).unwrap();
        assert_eq!(hello["codec"], "gzip1");
        let generation = hello["generation"].as_str().unwrap();
        // 首次连接接收设置和路由快照，后续请求只确认这两条消息
        next_data(&mut ws).await;
        next_data(&mut ws).await;
        let body = "会话内容".repeat(1024);
        let request = json!({"op":"ipc","id":7,"method":"invoke","seq":1,"ack":2,"body":body});
        let packed = crate::encoding::gzip_if_smaller(request.to_string().as_bytes()).unwrap();
        ws.send(WsMessage::Binary(packed)).await.unwrap();
        let ack = next_data(&mut ws).await.into_text().unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&ack).unwrap(),
            json!({"op":"ack","ack":1})
        );
        let WsMessage::Binary(data) = next_data(&mut ws).await else {
            panic!("expected a compressed reply");
        };
        let mut reply = String::new();
        flate2::read::GzDecoder::new(&data[..])
            .read_to_string(&mut reply)
            .unwrap();
        let frame: Value = serde_json::from_str(&reply).unwrap();
        assert_eq!(frame["value"]["value"], body);
        assert_eq!(frame["seq"], 3);

        // 损坏的消息不能推进确认序号，也不能改变重放队列的原始 JSON
        ws.send(WsMessage::Binary(vec![1, 2, 3].into()))
            .await
            .unwrap();
        let WsMessage::Close(Some(close)) = next_data(&mut ws).await else {
            panic!("expected close after corrupt gzip");
        };
        assert_eq!(u16::from(close.code), 1007);
        let mut resumed = connect(
            &base,
            &cookie,
            &format!("{id}&resume=2&generation={generation}"),
        )
        .await;
        let ready = next_data(&mut resumed).await.into_text().unwrap();
        let ready: Value = serde_json::from_str(&ready).unwrap();
        assert!(ready.get("codec").is_none());
        assert_eq!(ready["ack"], 1);
        assert_eq!(ready["generation"], generation);
        let WsMessage::Text(replay) = next_data(&mut resumed).await else {
            panic!("expected plain text replay");
        };
        assert_eq!(replay.as_str(), reply);
        resumed.close(None).await.unwrap();
        running.stop().await;
        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn malformed_json_in_gzip_requests_plain_replay() {
        let (root, _, running, base) = setup().await;
        let cookie = login(&base).await;
        let id = uuid::Uuid::new_v4();
        let mut ws = connect(&base, &cookie, &format!("{id}&resume=0&codec=gzip1")).await;
        // 跳过握手、设置和路由快照，发送 gzip 校验正确但 JSON 无效的消息
        for _ in 0..3 {
            next_data(&mut ws).await;
        }
        let packed = crate::encoding::gzip_if_smaller(&[b'x'; 1024]).unwrap();
        ws.send(WsMessage::Binary(packed)).await.unwrap();
        let result =
            tokio::time::timeout(std::time::Duration::from_secs(3), next_data(&mut ws)).await;
        running.stop().await;
        tokio::fs::remove_dir_all(root).await.unwrap();
        let WsMessage::Close(Some(close)) = result.unwrap() else {
            panic!("expected protocol fallback");
        };
        assert_eq!(u16::from(close.code), 1007);
    }

    #[tokio::test]
    async fn route_records_sync_across_clients_and_reconnect() {
        let (root, _, running, base) = setup().await;
        let cookie = login(&base).await;
        let mut first = socket(&base, &cookie, &uuid::Uuid::new_v4().to_string()).await;
        let mut second = socket(&base, &cookie, &uuid::Uuid::new_v4().to_string()).await;
        let record = json!({"hostId":"local","threadId":"shared-chat","turnId":"shared-turn","model":"actual-model","effort":"low","source":"model"});
        first
            .send(WsMessage::Text(
                json!({"op":"route","value":record}).to_string().into(),
            ))
            .await
            .unwrap();
        for peer in [&mut first, &mut second] {
            let message = tokio::time::timeout(std::time::Duration::from_secs(3), next_data(peer))
                .await
                .unwrap();
            let value: Value = serde_json::from_str(message.to_text().unwrap()).unwrap();
            assert_eq!(value, json!({"op":"route","value":record}));
        }
        // 本地 CDP 事件也经过同一广播路径，重复记录按轮次合并。
        running
            .gateway
            .attachment
            .frames
            .send(Arc::new(json!({"op":"route","value":record})))
            .unwrap();
        let _ = tokio::time::timeout(std::time::Duration::from_secs(3), next_data(&mut second))
            .await
            .unwrap();
        assert_eq!(running.gateway.routes.lock().await.len(), 1);
        let mut reconnected = connect(&base, &cookie, &uuid::Uuid::new_v4().to_string()).await;
        reconnected.next().await.unwrap().unwrap();
        let snapshot = next_data(&mut reconnected).await;
        let value: Value = serde_json::from_str(snapshot.to_text().unwrap()).unwrap();
        assert_eq!(value, json!({"op":"routes","value":[record]}));
        first.close(None).await.unwrap();
        second.close(None).await.unwrap();
        reconnected.close(None).await.unwrap();
        running.stop().await;
        tokio::fs::remove_dir_all(root).await.unwrap();
    }
    #[tokio::test]
    async fn auth_files_logout_and_instance_switch() {
        let (root, config, running, base) = setup().await;
        let http = reqwest::Client::new();
        assert_eq!(
            http.get(format!("{base}/oc/settings"))
                .send()
                .await
                .unwrap()
                .status(),
            401
        );
        let a = login(&base).await;
        let b = login(&base).await;
        let id = uuid::Uuid::new_v4().to_string();
        let mut ws = socket(&base, &a, &id).await;
        let body = json!({"op":"ipc","method":"invoke","channel":"future-channel","id":8,"client":"forged","body":{"value":42,"table":[]}});
        ws.send(WsMessage::Text(body.to_string().into()))
            .await
            .unwrap();
        let reply = next_data(&mut ws).await.into_text().unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&reply).unwrap()["value"]["value"],
            42
        );
        // Cap'n Web 的 push 必须先于 pull，不能把端口帧分派到无序并发任务。
        for seq in 0..100 {
            ws.send(WsMessage::Text(
                json!({"op":"port","key":"web:1","seq":seq,"client":"forged","body":empty()})
                    .to_string()
                    .into(),
            ))
            .await
            .unwrap();
        }
        ws.send(WsMessage::Text(body.to_string().into()))
            .await
            .unwrap();
        next_data(&mut ws).await;
        let seen = running.gateway.received.lock().await;
        let ports: Vec<_> = seen.iter().filter(|f| f["op"] == "port").collect();
        assert_eq!(ports.len(), 100);
        for (seq, frame) in ports.iter().enumerate() {
            assert_eq!(frame["seq"], seq);
            assert_eq!(frame["client"], id);
        }
        drop(seen);
        let upload = http
            .post(format!(
                "{base}/oc/files/upload?client={id}&name=sample.txt"
            ))
            .header("Origin", &base)
            .header("Cookie", &a)
            .body("test binary payload")
            .send()
            .await
            .unwrap();
        assert_eq!(upload.status(), 200);
        let file: Value = upload.json().await.unwrap();
        let ticket: Value = http
            .post(format!("{base}/oc/files/download?client={id}"))
            .header("Origin", &base)
            .header("Cookie", &a)
            .json(&json!({"path":file["fsPath"]}))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        // 下载详情与宿主文件元数据一致。
        let actual = std::fs::canonicalize(file["fsPath"].as_str().unwrap()).unwrap();
        let metadata = std::fs::metadata(&actual).unwrap();
        assert_eq!(ticket["path"], json!(dunce::simplified(&actual)));
        assert_eq!(ticket["size"], "test binary payload".len());
        assert_eq!(
            ticket["modifiedAt"],
            metadata
                .modified()
                .unwrap()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_millis() as u64
        );
        // 文件菜单复用票据接口；其他认证会话无法读取此下载链接。
        assert_eq!(
            http.get(format!("{}{}", base, ticket["href"].as_str().unwrap()))
                .header("Cookie", &b)
                .send()
                .await
                .unwrap()
                .status(),
            410
        );
        // 无活动网页身份、远程主机与目录请求均不产生下载票据。
        for (client, body) in [
            (
                uuid::Uuid::new_v4().to_string(),
                json!({"path":file["fsPath"],"hostId":"local"}),
            ),
            (
                id.clone(),
                json!({"path":file["fsPath"],"hostId":"ssh:remote"}),
            ),
            (id.clone(), json!({"path":root,"hostId":"local"})),
        ] {
            let rejected = http
                .post(format!("{base}/oc/files/download?client={client}"))
                .header("Origin", &base)
                .header("Cookie", &a)
                .json(&body)
                .send()
                .await
                .unwrap();
            assert!(!rejected.status().is_success());
        }
        assert_eq!(
            http.get(format!("{}{}", base, ticket["href"].as_str().unwrap()))
                .header("Cookie", &a)
                .send()
                .await
                .unwrap()
                .text()
                .await
                .unwrap(),
            "test binary payload"
        );
        let response = http
            .post(format!("{base}/oc/logout"))
            .header("Origin", &base)
            .header("Cookie", &a)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 200);
        assert!(matches!(next_data(&mut ws).await, WsMessage::Close(_)));
        assert_eq!(
            http.get(format!("{base}/oc/settings"))
                .header("Cookie", &a)
                .send()
                .await
                .unwrap()
                .status(),
            401
        );
        assert_eq!(
            http.get(format!("{base}/oc/settings"))
                .header("Cookie", &b)
                .send()
                .await
                .unwrap()
                .status(),
            200
        );
        running.stop().await;
        let i = Instance {
            id: "other".into(),
            name: "other".into(),
            description: String::new(),
            kind: "custom".into(),
            port: 19336,
            web_port: config.instances[0].web_port,
            access_password: None,
            session_duration_hours: crate::config::default_session_duration_hours(),
            lan: false,
            lan_address: None,
            executable: String::new(),
            profile: "/tmp/fixture-profile".into(),
            home: "/tmp/fixture-home".into(),
        };
        let second = Gateway::start(
            root.clone(),
            config,
            i,
            true,
            Prices::new(root.clone(), false),
        )
        .await
        .unwrap();
        assert_eq!(
            http.get(format!("{base}/oc/settings"))
                .header("Cookie", &b)
                .send()
                .await
                .unwrap()
                .status(),
            401
        );
        second.stop().await;
        tokio::fs::remove_dir_all(root).await.unwrap();
    }
}
