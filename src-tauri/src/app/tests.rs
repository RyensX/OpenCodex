use super::*;
use crate::config;
use futures_util::StreamExt;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
#[tokio::test]
async fn concurrent_instances_keep_ports_cookies_connections_and_uptime_independent() {
    let root = std::env::temp_dir().join(format!("oc-parallel-{}", uuid::Uuid::new_v4()));
    let mut store = Store::load(root.clone()).unwrap();
    let a = store
        .add(
            "A".into(),
            String::new(),
            None,
            None,
            String::new(),
            None,
            crate::config::default_session_duration_hours(),
        )
        .unwrap();
    let b = store
        .add(
            "B".into(),
            String::new(),
            None,
            None,
            String::new(),
            None,
            crate::config::default_session_duration_hours(),
        )
        .unwrap();
    let reserve_a = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let reserve_b = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port_a = reserve_a.local_addr().unwrap().port();
    let port_b = reserve_b.local_addr().unwrap().port();
    store
        .config
        .instances
        .iter_mut()
        .find(|i| i.id == a.id)
        .unwrap()
        .web_port = port_a;
    store
        .config
        .instances
        .iter_mut()
        .find(|i| i.id == b.id)
        .unwrap()
        .web_port = port_b;
    store.config.password_hash = config::password_hash("parallel-fixture-password").unwrap();
    store.persist().unwrap();
    let state = AppState::new(store);
    drop(reserve_a);
    drop(reserve_b);
    let (first, second) = tokio::join!(
        state.connect_with(&a.id, true, None),
        state.connect_with(&b.id, true, None)
    );
    first.unwrap();
    second.unwrap();
    let snapshot = state.snapshot().await;
    assert_eq!(snapshot["summary"]["runningInstances"], 2);
    assert_eq!(snapshot["summary"]["connectedInstances"], 2);
    let base_a = format!("http://127.0.0.1:{port_a}");
    let base_b = format!("http://127.0.0.1:{port_b}");
    let http = reqwest::Client::new();
    async fn login(http: &reqwest::Client, base: &str) -> String {
        let response = http
            .post(format!("{base}/oc/login"))
            .header("Origin", base)
            .json(&json!({"password":"parallel-fixture-password"}))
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
            .to_string()
    }
    let cookie_a = login(&http, &base_a).await;
    let cookie_b = login(&http, &base_b).await;
    assert_ne!(cookie_a.split('=').next(), cookie_b.split('=').next());
    let both = format!("{cookie_a}; {cookie_b}");
    for base in [&base_a, &base_b] {
        assert_eq!(
            http.get(format!("{base}/oc/settings"))
                .header("Cookie", &both)
                .send()
                .await
                .unwrap()
                .status(),
            200
        );
    }
    assert_eq!(
        http.get(format!("{base_b}/oc/settings"))
            .header("Cookie", &cookie_a)
            .send()
            .await
            .unwrap()
            .status(),
        401
    );
    let mut sockets = vec![];
    for base in [&base_a, &base_b] {
        let mut request = format!(
            "{}/oc/events?client={}",
            base.replace("http:", "ws:"),
            uuid::Uuid::new_v4()
        )
        .into_client_request()
        .unwrap();
        request
            .headers_mut()
            .insert("Origin", base.parse().unwrap());
        request
            .headers_mut()
            .insert("Cookie", both.parse().unwrap());
        let (mut socket, _) = tokio_tungstenite::connect_async(request).await.unwrap();
        socket.next().await.unwrap().unwrap();
        socket.next().await.unwrap().unwrap(); // 调度记录初始快照
        sockets.push(socket);
    }
    let snapshot = state.snapshot().await;
    assert_eq!(snapshot["summary"]["connections"], 2);
    assert_eq!(snapshot["runtimes"][&a.id]["clients"], 1);
    assert_eq!(snapshot["runtimes"][&b.id]["clients"], 1);
    http.post(format!("{base_a}/oc/logout"))
        .header("Origin", &base_a)
        .header("Cookie", &both)
        .send()
        .await
        .unwrap();
    assert!(matches!(
        sockets[0].next().await.unwrap().unwrap(),
        tokio_tungstenite::tungstenite::Message::Close(_)
    ));
    assert_eq!(
        http.get(format!("{base_b}/oc/settings"))
            .header("Cookie", &both)
            .send()
            .await
            .unwrap()
            .status(),
        200
    );
    state.stop_instance(&a.id).await;
    let snapshot = state.snapshot().await;
    assert_eq!(snapshot["summary"]["runningInstances"], 1);
    assert_eq!(snapshot["runtimes"][&b.id]["running"], true);
    assert_eq!(snapshot["runtimes"][&b.id]["clients"], 1);
    assert!(snapshot["runtimes"][&b.id]["startedAt"].is_u64());
    sockets[1].close(None).await.unwrap();
    state.stop_all().await;
    assert_eq!(state.snapshot().await["summary"]["runningInstances"], 0);
    std::fs::remove_dir_all(root).unwrap();
}
