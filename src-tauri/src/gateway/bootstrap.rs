//! 将浏览器运行时与本机 preload 按原顺序装配。
use super::Gateway;
use crate::error::{Error, Result};
use regex::bytes::Regex;
use serde_json::json;
use std::sync::LazyLock;

// 记录官方宿主初始化函数，换代后可在原页面重新调用。按能力识别，不依赖 chunk 的文件名。
pub(super) fn expose_host_initializer(source: &[u8]) -> Option<Vec<u8>> {
    static HOST_INIT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
            r"(async\s+function\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\(\s*\)\s*\{)",
            r"(\s*(?:\(0,\s*)?[a-zA-Z0-9_$]+\.setAppHost\)?\s*\()"
        ))
        .unwrap()
    });
    let captures = HOST_INIT.captures(source)?;
    let end = captures.get(0)?.end();
    if !source[end..source.len().min(end + 512)]
        .windows(b".setAppServices".len())
        .any(|part| part == b".setAppServices")
    {
        return None;
    }
    Some(
        HOST_INIT
            .replace(source, &b"${1}globalThis.__ocConnectAppHost=${2};${3}"[..])
            .into_owned(),
    )
}

impl Gateway {
    pub(super) async fn bootstrap(&self) -> Result<String> {
        let (metadata, wrappers) = if self.fixture {
            (
                json!({"platform":"fixture"}),
                vec![
                    json!({"source":"function(require,module,exports,process){const e=require('electron');e.contextBridge.exposeInMainWorld('fixture',e.ipcRenderer)}","names":["require","module","exports","process"]}),
                ],
            )
        } else {
            let live = self
                .attachment
                .live
                .read()
                .await
                .clone()
                .ok_or(Error::message("attachment.errors.hostDisconnected"))?;
            (live.metadata.clone(), live.wrappers.clone())
        };
        let mut text = format!(
            "globalThis.__ocSettings={};globalThis.__ocProcess={};\n{}\n",
            self.enhancement_settings().await,
            metadata,
            include_str!("../../../dist/browser.js")
        );
        for wrapper in wrappers {
            let args = wrapper["names"]
                .as_array()
                .unwrap()
                .iter()
                .map(|n| format!("env[{n}]"))
                .collect::<Vec<_>>()
                .join(",");
            text.push_str(&format!("{{const module={{exports:{{}}}};const env={{module,exports:module.exports,require:globalThis.__ocRequire,process:globalThis.__ocProcess,global:globalThis,setImmediate:(f,...a)=>setTimeout(f,0,...a),clearImmediate:clearTimeout}};({}\n)({args});}}\n",wrapper["source"].as_str().unwrap()));
        }
        Ok(text)
    }
}
