//! 在资源鉴权和读取之后协商传输表示，再按选中的表示处理条件请求。
use axum::{
    body::{to_bytes, Body, Bytes, HttpBody},
    http::HeaderMap,
    response::Response,
};
use base64::Engine;
use flate2::{write::GzEncoder, Compression};
use sha2::{Digest, Sha256};
use std::{
    collections::VecDeque,
    io::Write,
    sync::{Arc, LazyLock, Mutex, OnceLock},
};

type Compressed = Option<(Bytes, String)>;
type Slot = Arc<OnceLock<Compressed>>;
static CACHE: LazyLock<Mutex<VecDeque<(String, usize, Slot)>>> = LazyLock::new(Default::default);

// HTTP 和 WebSocket 共用压缩策略，只有 HTTP 表示需要 ETag 和缓存
pub(crate) fn gzip_if_smaller(data: &[u8]) -> Option<Bytes> {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::fast());
    encoder.write_all(data).ok()?;
    let bytes = encoder.finish().ok()?;
    if bytes.len() >= data.len() {
        return None;
    }
    Some(bytes.into())
}

fn compress(data: &Bytes) -> Compressed {
    let bytes = gzip_if_smaller(data)?;
    let digest = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(&bytes));
    Some((bytes, format!("\"{digest}\"")))
}

fn cached_slot(tag: &str, len: usize) -> Slot {
    let mut cache = CACHE.lock().unwrap();
    if let Some(i) = cache.iter().position(|entry| entry.0 == tag) {
        let entry = cache.remove(i).unwrap();
        let slot = entry.2.clone();
        cache.push_back(entry);
        return slot;
    }
    let slot = Slot::default();
    // 按原文长度预留空间；只缓存更小的压缩结果，压缩进行中也计入配额。
    if len <= 16 << 20 {
        let mut used = cache.iter().map(|e| e.1).sum::<usize>() + len;
        while used > 64 << 20 {
            used -= cache.pop_front().unwrap().1;
        }
        cache.push_back((tag.to_owned(), len, slot.clone()));
    }
    slot
}

fn accepts_gzip(headers: &HeaderMap) -> bool {
    let (mut gzip, mut wildcard, mut identity) = (None, None, None);
    for item in headers
        .get_all("accept-encoding")
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(','))
    {
        let mut parts = item.trim().split(';');
        let name = parts.next().unwrap_or("").trim();
        let weight = parts
            .find_map(|p| {
                let (k, v) = p.trim().split_once('=')?;
                k.trim().eq_ignore_ascii_case("q").then(|| {
                    v.trim()
                        .parse::<f32>()
                        .ok()
                        .filter(|q| (0.0..=1.0).contains(q))
                        .unwrap_or(0.0)
                })
            })
            .unwrap_or(1.0);
        if name.eq_ignore_ascii_case("gzip") {
            gzip = Some(weight);
        } else if name == "*" {
            wildcard = Some(weight);
        } else if name.eq_ignore_ascii_case("identity") {
            identity = Some(weight);
        }
    }
    let q = gzip.or(wildcard).unwrap_or(0.0);
    q > 0.0 && q >= identity.unwrap_or(0.0)
}

pub async fn negotiate(mut res: Response, headers: &HeaderMap, precompressed: bool) -> Response {
    if res.status() != 200 {
        return res;
    }
    let mime = res
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim();
    let text = mime.starts_with("text/")
        || mime.ends_with("+json")
        || matches!(
            mime,
            "application/json" | "application/javascript" | "image/svg+xml"
        );
    let len = res.body().size_hint().exact();
    if !precompressed
        && text
        && len.is_some_and(|n| n >= 1024)
        && !res.headers().contains_key("content-encoding")
    {
        res.headers_mut()
            .append("vary", "Accept-Encoding".parse().unwrap());
        if accepts_gzip(headers) {
            let tag = res
                .headers()
                .get("etag")
                .and_then(|v| v.to_str().ok())
                .map(str::to_owned);
            // 此分支只处理具有确定长度的缓冲正文，流式下载走原有响应路径。
            let body = std::mem::take(res.body_mut());
            let Ok(bytes) = to_bytes(body, usize::MAX).await else {
                return axum::http::Response::builder()
                    .status(500)
                    .body(Body::empty())
                    .unwrap();
            };
            let slot = tag.as_deref().map(|tag| cached_slot(tag, bytes.len()));
            let encoded = if let Some(ready) = slot.as_ref().and_then(|slot| slot.get()) {
                ready.clone()
            } else {
                let source = bytes.clone();
                tokio::task::spawn_blocking(move || match slot {
                    Some(slot) => slot.get_or_init(|| compress(&source)).clone(),
                    None => compress(&source),
                })
                .await
                .ok()
                .flatten()
            };
            if let Some((compressed, digest)) = encoded {
                res.headers_mut()
                    .insert("content-encoding", "gzip".parse().unwrap());
                if res.headers().contains_key("etag") {
                    res.headers_mut().insert("etag", digest.parse().unwrap());
                }
                res.headers_mut().remove("content-length");
                *res.body_mut() = Body::from(compressed);
            } else {
                *res.body_mut() = Body::from(bytes);
            }
        }
    }
    // 压缩版与未压缩表示的强 ETag 不同，304 同样携带协商与缓存字段。
    if let Some(tag) = res.headers().get("etag").and_then(|v| v.to_str().ok()) {
        if headers
            .get_all("if-none-match")
            .iter()
            .filter_map(|v| v.to_str().ok())
            .flat_map(|s| s.split(','))
            .map(str::trim)
            .any(|v| v == "*" || v.trim_start_matches("W/") == tag)
        {
            *res.status_mut() = axum::http::StatusCode::NOT_MODIFIED;
            res.headers_mut().remove("content-length");
            *res.body_mut() = Body::empty();
        }
    }
    res
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    fn sample() -> Response {
        Response::builder()
            .header("content-type", "text/javascript")
            .header("etag", "\"v1\"")
            .body(Body::from("example();".repeat(800)))
            .unwrap()
    }
    #[tokio::test]
    async fn gzip_validators_follow_selected_representation() {
        let mut h = HeaderMap::new();
        h.insert("accept-encoding", "br, gzip".parse().unwrap());
        h.insert("if-none-match", "\"v1\"".parse().unwrap());
        let r = negotiate(sample(), &h, false).await;
        assert_eq!(r.status(), 200);
        assert_eq!(r.headers()["vary"], "Accept-Encoding");
        assert_eq!(r.headers()["content-encoding"], "gzip");
        let tag = r.headers()["etag"].clone();
        let bytes = to_bytes(r.into_body(), 8192).await.unwrap();
        let mut decoded = String::new();
        flate2::read::GzDecoder::new(&bytes[..])
            .read_to_string(&mut decoded)
            .unwrap();
        assert_eq!(decoded, "example();".repeat(800));
        h.insert("if-none-match", tag);
        let cached = negotiate(sample(), &h, false).await;
        assert_eq!(cached.status(), 304);
        assert!(to_bytes(cached.into_body(), 1).await.unwrap().is_empty());
        // 显式禁用 gzip 优先于通配符，旧压缩版标签不能校验未压缩表示。
        h.insert("accept-encoding", "gzip;q=0, *;q=1".parse().unwrap());
        let identity = negotiate(sample(), &h, false).await;
        assert_eq!(identity.status(), 200);
        assert_eq!(identity.headers()["etag"], "\"v1\"");
        assert!(!identity.headers().contains_key("content-encoding"));
        h.insert("accept-encoding", "gzip".parse().unwrap());
        assert!(!negotiate(sample(), &h, true)
            .await
            .headers()
            .contains_key("content-encoding"));
    }
}
