//! HTTP 参数、认证与资源响应；路由判断顺序保持不变。
use super::bootstrap::{adapt_web_script, module_resource, version_modules};
use super::files::{download, file_action};
use super::Gateway;
use crate::{
    assets::{policy, Asset, Policy},
    enhancements::token_usage::UsageQuery,
    error::{err, Error, Result},
    locale::Locale,
};
use axum::{
    body::{to_bytes, Body},
    extract::{ConnectInfo, State},
    http::{HeaderMap, Request},
    response::Response,
};
use serde_json::{json, Value};
use std::{collections::HashMap, net::SocketAddr, sync::Arc};
pub(super) fn response(status: u16, kind: &str, bytes: impl Into<Body>) -> Response {
    Response::builder()
        .status(status)
        .header("Content-Type", kind)
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header("Referrer-Policy", "no-referrer")
        .body(bytes.into())
        .unwrap()
}
// 先经过实例认证，再按当前内容的 ETag 返回实体或 304。
pub(super) fn asset_response(asset: Asset, policy: Policy) -> Response {
    let Some(tag) = asset.tag else {
        return response(asset.status, &asset.kind, asset.bytes);
    };
    let mut res = response(asset.status, &asset.kind, asset.bytes);
    res.headers_mut().insert("etag", tag.parse().unwrap());
    res.headers_mut().insert(
        "cache-control",
        if policy == Policy::Immutable {
            "private, max-age=31536000, immutable"
        } else {
            "private, no-cache"
        }
        .parse()
        .unwrap(),
    );
    res
}
pub(super) fn json_response(status: u16, value: Value) -> Response {
    response(status, "application/json", value.to_string())
}
pub(super) fn error_response(status: u16, message: &str) -> Response {
    json_response(status, json!({"error":message}))
}
fn gateway_page(g: &Gateway, locale: Locale, template: &str, labels: &[(&str, &str)]) -> Response {
    let localized = labels.iter().fold(
        template.replace("{{LANG}}", locale.tag()),
        |html, &(token, label)| html.replace(token, label),
    );
    // 先替换内置文案，再把实例名称作为转义后的 HTML 文本插入。
    let name = g
        .instance
        .display_name(locale)
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;");
    let mut page = response(
        200,
        "text/html; charset=utf-8",
        localized.replace("{{INSTANCE_NAME}}", &name),
    );
    page.headers_mut().insert(
        "content-language",
        axum::http::HeaderValue::from_static(locale.tag()),
    );
    page
}
pub(super) fn origin(headers: &HeaderMap) -> bool {
    let host = headers.get("host").and_then(|h| h.to_str().ok());
    let source = headers
        .get("origin")
        .and_then(|h| h.to_str().ok())
        .and_then(|v| url::Url::parse(v).ok());
    source.is_some_and(|u| {
        ["http", "https"].contains(&u.scheme())
            && host == Some(&u[url::Position::BeforeHost..url::Position::AfterPort])
    })
}
pub(super) fn query(uri: &axum::http::Uri) -> HashMap<String, String> {
    url::form_urlencoded::parse(uri.query().unwrap_or("").as_bytes())
        .into_owned()
        .collect()
}
pub(super) fn client(query: &HashMap<String, String>) -> Result<String> {
    let id = query
        .get("client")
        .ok_or(Error::message("gateway.sessions.errors.clientIdMissing"))?;
    uuid::Uuid::parse_str(id).map_err(err)?;
    Ok(id.clone())
}
pub(super) fn empty() -> Value {
    json!({"value":{"atom":"void"},"table":[]})
}
pub(super) async fn handle(
    State(g): State<Arc<Gateway>>,
    ConnectInfo(address): ConnectInfo<SocketAddr>,
    request: Request<Body>,
) -> Response {
    let headers = request.headers().clone();
    let path = request.uri().path();
    let precompressed =
        path.ends_with(".codex-gzip") || path.ends_with(".gz") || path.ends_with(".br");
    let locale = g.locale().await;
    let result = match dispatch(g, address, request, locale).await {
        Ok(r) => r,
        Err(error) => error_response(502, &error.localized(locale)),
    };
    crate::encoding::negotiate(result, &headers, precompressed).await
}
async fn dispatch(
    g: Arc<Gateway>,
    address: SocketAddr,
    request: Request<Body>,
    locale: Locale,
) -> Result<Response> {
    let method = request.method().clone();
    let path = request.uri().path().to_string();
    // 会话直链与首页共用登录页和应用入口，静态资源仍按原路径加载。
    let conversation = path.strip_prefix("/c/").filter(|id| {
        !id.is_empty()
            && id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    });
    let entry = conversation.is_some() || path == "/" || path == "/index.html";
    let resource = request
        .uri()
        .path_and_query()
        .map(|v| v.as_str())
        .unwrap_or("/")
        .to_string();
    let q = query(request.uri());
    let headers = request.headers().clone();
    if path == "/oc/health" {
        return Ok(json_response(
            200,
            json!({"ready":g.fixture||g.attachment.live.read().await.is_some()}),
        ));
    }
    if path == "/oc/brand.png" {
        return Ok(response(
            200,
            "image/png",
            include_bytes!("../../../launcher/brand.png").as_slice(),
        ));
    }
    if path == "/oc/login.js" {
        return Ok(response(
            200,
            "text/javascript",
            include_str!("../../../gateway/pages/login.js"),
        ));
    }
    if method != "GET" && !origin(&headers) {
        return Ok(error_response(
            403,
            locale.text("gateway.http.errors.originMismatch"),
        ));
    }
    if path == "/oc/login" && method == "POST" {
        let data = to_bytes(request.into_body(), 4096).await.map_err(err)?;
        let value: Value = serde_json::from_slice(&data).map_err(err)?;
        let password = value["password"].as_str().unwrap_or("").to_string();
        let auth = g.clone();
        let key = tokio::task::spawn_blocking(move || {
            auth.auth
                .blocking_lock()
                .login(&password, address.ip().to_string())
        })
        .await
        .map_err(err)?;
        return Ok(match key {
            Ok(key) => {
                let mut r = json_response(200, json!({"ok":true}));
                let secure = headers
                    .get("origin")
                    .and_then(|v| v.to_str().ok())
                    .is_some_and(|v| v.starts_with("https://"));
                set_session_cookie(&mut r, &g, &key, secure);
                r
            }
            Err(error) => error_response(401, &error.localized(locale)),
        });
    }
    let Some(session) = g.session(&headers).await else {
        // 仅本机入口可自动建立会话，后续资源、接口和 WebSocket 仍使用会话认证。
        if method == "GET"
            && entry
            && !g.instance.lan
            && g.instance.access_password.is_none()
            && address.ip().is_loopback()
            && headers
                .get("host")
                .and_then(|h| h.to_str().ok())
                .and_then(|host| host.parse::<axum::http::uri::Authority>().ok())
                .is_some_and(|host| matches!(host.host(), "127.0.0.1" | "localhost" | "[::1]"))
        {
            let mut page = serve_page(&g, locale, &path, &resource, entry, conversation).await?;
            let key = g.auth.lock().await.issue_session();
            set_session_cookie(&mut page, &g, &key, false);
            return Ok(page);
        }
        return Ok(if method == "GET" && entry {
            gateway_page(
                &g,
                locale,
                include_str!("../../../gateway/pages/login.html"),
                &[
                    ("{{ACCESS}}", locale.text("gateway.auth.page.title")),
                    ("{{PASSWORD}}", locale.text("gateway.auth.page.password")),
                    (
                        "{{PASSWORD_PROMPT}}",
                        locale.text("gateway.auth.page.passwordPrompt"),
                    ),
                    ("{{CONNECT}}", locale.text("gateway.auth.page.connect")),
                    ("{{SIGNING_IN}}", locale.text("gateway.auth.page.signingIn")),
                    (
                        "{{SIGN_IN_FAILED}}",
                        locale.text("gateway.auth.page.signInFailed"),
                    ),
                    ("{{FOOTNOTE}}", locale.text("gateway.auth.page.footnote")),
                ],
            )
        } else {
            error_response(401, locale.text("gateway.auth.errors.sessionExpired"))
        });
    };
    if path == "/oc/logout" && method == "POST" {
        g.auth.lock().await.revoke(&session.owner);
        for peer in g
            .connections
            .peers
            .lock()
            .await
            .values()
            .filter(|p| p.owner == session.owner)
        {
            peer.close(4001, "Logged out");
        }
        let mut r = json_response(200, json!({"ok":true}));
        r.headers_mut().insert(
            "set-cookie",
            format!(
                "{}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0",
                g.cookie_name()
            )
            .parse()
            .unwrap(),
        );
        return Ok(r);
    }
    // 片段脚本只在独立的不透明来源中执行，主应用的 CSP 保持不变。
    if path == "/oc/fragment-frame" && method == "GET" {
        let mut frame = response(
            200,
            "text/html; charset=utf-8",
            include_str!("../../../gateway/pages/fragment.html"),
        );
        frame.headers_mut().insert(
            "content-security-policy",
            concat!(
                "sandbox allow-scripts; default-src 'none'; base-uri 'none'; ",
                "frame-ancestors 'self'; form-action 'none'; style-src 'unsafe-inline'; ",
                // 历史图表按版本导入官方绘图库，仅允许隔离页加载图表目录中的脚本。
                "script-src 'unsafe-inline' https://persistent.oaistatic.com/plugins/visualize/charts/; ",
                "img-src data: blob:; font-src data:"
            )
            .parse()
            .unwrap(),
        );
        return Ok(frame);
    }
    if path == "/oc/settings" {
        return Ok(json_response(200, g.settings.read().await.clone()));
    }
    if path == "/oc/status" {
        let mut status = g.attachment.status(locale).await;
        status["locale"] = json!(locale.tag());
        return Ok(json_response(200, status));
    }
    // 仅开放选路操作，分类模型和档位由宿主配置决定。
    if path == "/oc/select-route" && method == "POST" {
        if g.settings.read().await["enhancements"]["smartRouting"] != true {
            return Ok(json_response(200, Value::Null));
        }
        let data = to_bytes(request.into_body(), 1024 * 1024)
            .await
            .map_err(err)?;
        let query: Value = serde_json::from_slice(&data).map_err(err)?;
        return Ok(json_response(200, g.attachment.select_route(query).await?));
    }
    if path == "/oc/token-usage" && method == "POST" {
        // 认证后的网页只按会话和轮次查询统计数字，日志内容留在宿主。
        let data = to_bytes(request.into_body(), 8192).await.map_err(err)?;
        let query: UsageQuery = serde_json::from_slice(&data).map_err(err)?;
        if g.settings.read().await["enhancements"][query.setting()] != true {
            return Ok(json_response(200, json!({})));
        }
        return Ok(json_response(200, g.usage.read(query).await?));
    }
    if path == "/oc/ipc" && method == "POST" {
        let id = client(&q)?;
        if let Err(error) = g.claim(&id, &session).await {
            return Ok(error_response(403, &error.localized(locale)));
        }
        let bytes = to_bytes(request.into_body(), 32 * 1024 * 1024)
            .await
            .map_err(err)?;
        let mut frame: Value = serde_json::from_slice(&bytes).map_err(err)?;
        if frame["op"] != "ipc" {
            return Err(Error::message("gateway.http.errors.invalidSyncRequest"));
        }
        frame["client"] = json!(id);
        return Ok(json_response(200, json!({"value":g.native(frame).await?})));
    }
    if path.starts_with("/oc/files/") && method == "POST" {
        let id = client(&q)?;
        g.active(&id, &session).await?;
        let bytes = to_bytes(request.into_body(), 32 * 1024 * 1024)
            .await
            .map_err(err)?;
        let value = file_action(&g, &session, id, &q, &path[10..], bytes).await?;
        return Ok(json_response(200, value));
    }
    if let Some(key) = path.strip_prefix("/oc/download/") {
        return download(&g, &session, key, locale).await;
    }
    if path == "/oc/bootstrap.js" {
        return Ok(response(200, "text/javascript", g.bootstrap().await?));
    }
    if method != "GET" {
        return Ok(error_response(
            405,
            locale.text("gateway.http.errors.unsupportedRequest"),
        ));
    }
    serve_page(&g, locale, &path, &resource, entry, conversation).await
}

fn set_session_cookie(r: &mut Response, g: &Gateway, key: &str, secure: bool) {
    r.headers_mut().insert(
        "set-cookie",
        format!(
            "{}={key}; HttpOnly; SameSite=Strict; Path=/; Max-Age={}{}",
            g.cookie_name(),
            g.instance.session_duration_secs(),
            if secure { "; Secure" } else { "" }
        )
        .parse()
        .unwrap(),
    );
}

async fn serve_page(
    g: &Gateway,
    locale: Locale,
    path: &str,
    resource: &str,
    entry: bool,
    conversation: Option<&str>,
) -> Result<Response> {
    if !g.fixture && g.attachment.live.read().await.is_none() {
        return Ok(gateway_page(
            g,
            locale,
            include_str!("../../../gateway/pages/wait.html"),
            &[("{{CONNECTING}}", locale.text("gateway.wait.page.title"))],
        ));
    }
    let resource = module_resource(resource);
    let (status, kind, mut bytes) = if g.fixture {
        (
            200,
            "text/html; charset=utf-8".to_string(),
            include_bytes!("../../../test/fixtures/browser.html").to_vec(),
        )
    } else {
        let r = g
            .attachment
            .resource(if entry { "/index.html" } else { resource })
            .await?;
        if !entry {
            if r.status == 200 && (path.ends_with(".js") || path.ends_with(".mjs")) {
                if let Some(source) = adapt_web_script(&r.bytes) {
                    let asset = Asset::new(r.status, r.kind, source.into(), Policy::Revalidate);
                    return Ok(asset_response(asset, Policy::Revalidate));
                }
            }
            return Ok(asset_response(r, policy(resource)));
        }
        (r.status, r.kind, r.bytes.to_vec())
    };
    if entry {
        let html = version_modules(&String::from_utf8(bytes).map_err(err)?);
        let re = regex::Regex::new(r"(?i)<head(?:\s[^>]*)?>").unwrap();
        // 客户端在启动时读取首个 initial-route，先于引导脚本提供内部会话路径。
        let initial_route = conversation
            .map(|id| format!(r#"<meta name="initial-route" content="/local/{id}">"#))
            .unwrap_or_default();
        let head =
            format!(r#"$0<base href="/">{initial_route}<script src="/oc/bootstrap.js"></script>"#);
        bytes = re.replace(&html, head.as_str()).as_bytes().to_vec();
    }
    Ok(response(status, &kind, bytes))
}
