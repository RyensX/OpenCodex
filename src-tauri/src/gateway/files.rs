//! 宿主文件操作与下载票据，保留原有路径校验和有效期。
use super::{
    http::{error_response, response},
    Gateway,
};
use crate::{
    auth::{now, token, Session},
    error::{err, Error, Result},
    locale::Locale,
};
use axum::{body::Body, response::Response};
use serde_json::{json, Value};
use std::{collections::HashMap, path::PathBuf};
#[derive(Clone)]
pub(super) struct Ticket {
    pub(super) owner: String,
    pub(super) client: String,
    pub(super) path: PathBuf,
    pub(super) name: String,
    pub(super) expires: u64,
}
pub(super) async fn file_action(
    g: &Gateway,
    session: &Session,
    id: String,
    q: &HashMap<String, String>,
    action: &str,
    bytes: axum::body::Bytes,
) -> Result<Value> {
    let value = if action == "upload" {
        let name = std::path::Path::new(q.get("name").map(String::as_str).unwrap_or("attachment"))
            .file_name()
            .and_then(|v| v.to_str())
            .ok_or(Error::message("gateway.files.errors.invalidName"))?;
        let dir = g.root.join("uploads").join(&g.instance.id).join(token());
        tokio::fs::create_dir_all(&dir).await.map_err(err)?;
        let file = dir.join(name);
        tokio::fs::write(&file, bytes).await.map_err(err)?;
        json!({"label":name,"path":file,"fsPath":file})
    } else {
        let body: Value = serde_json::from_slice(&bytes).map_err(err)?;
        let p = PathBuf::from(
            body["path"]
                .as_str()
                .ok_or(Error::message("gateway.files.errors.pathRequired"))?,
        );
        if !p.is_absolute() {
            return Err(Error::message("gateway.files.errors.absolutePathRequired"));
        }
        if action == "save" {
            let parent = tokio::fs::canonicalize(
                p.parent()
                    .ok_or(Error::message("gateway.files.errors.invalidPath"))?,
            )
            .await
            .map_err(err)?;
            let target = parent.join(
                p.file_name()
                    .ok_or(Error::message("gateway.files.errors.invalidPath"))?,
            );
            if target.exists() && !target.is_file() {
                return Err(Error::message("gateway.files.errors.notAFile"));
            }
            json!({"path":dunce::simplified(&target),"exists":target.exists()})
        } else {
            let canonical = tokio::fs::canonicalize(p).await.map_err(err)?;
            let metadata = tokio::fs::metadata(&canonical).await.map_err(err)?;
            let directory = body["directory"] == true;
            if directory && !metadata.is_dir() || !directory && !metadata.is_file() {
                return Err(Error::message("gateway.files.errors.typeMismatch"));
            }
            let name = canonical
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string();
            if action == "resolve" {
                // Windows 的普通盘符路径更适合传回桌面客户端。
                let path = dunce::simplified(&canonical);
                json!({"label":name,"path":path,"fsPath":path})
            } else if action == "download" {
                if body.get("hostId").is_some() && body["hostId"] != "local" {
                    return Err(Error::message("gateway.files.errors.hostFileRequired"));
                }
                let key = token();
                // 展示信息取自这次准备下载的宿主文件，路径采用平台常用格式。
                let path = dunce::simplified(&canonical).to_path_buf();
                let modified_at = metadata
                    .modified()
                    .ok()
                    .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|duration| duration.as_millis() as u64);
                g.tickets.lock().await.insert(
                    key.clone(),
                    Ticket {
                        owner: session.owner.clone(),
                        client: id,
                        path: canonical,
                        name: name.clone(),
                        expires: now() + 300,
                    },
                );
                json!({"href":format!("/oc/download/{key}"),"name":name,"path":path,"size":metadata.len(),"modifiedAt":modified_at})
            } else {
                return Err(Error::message("gateway.files.errors.unknownAction"));
            }
        }
    };
    Ok(value)
}
pub(super) async fn download(
    g: &Gateway,
    session: &Session,
    key: &str,
    locale: Locale,
) -> Result<Response> {
    let item = g.tickets.lock().await.get(key).cloned();
    let Some(t) = item.filter(|t| t.owner == session.owner && t.expires > now()) else {
        return Ok(error_response(
            410,
            locale.text("gateway.files.errors.downloadExpired"),
        ));
    };
    let data = tokio::fs::File::open(t.path).await.map_err(err)?;
    let mut r = response(
        200,
        "application/octet-stream",
        Body::from_stream(tokio_util::io::ReaderStream::new(data)),
    );
    let encoded: String = url::form_urlencoded::byte_serialize(t.name.as_bytes()).collect();
    r.headers_mut().insert(
        "content-disposition",
        format!("attachment; filename*=UTF-8''{encoded}")
            .parse()
            .map_err(err)?,
    );
    Ok(r)
}
