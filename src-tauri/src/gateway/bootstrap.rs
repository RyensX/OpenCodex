//! 将浏览器运行时与本机 preload 按原顺序装配。
use super::Gateway;
use crate::error::{Error, Result};
use regex::bytes::Regex;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::sync::LazyLock;

const WEB_PATCHES: &str = include_str!("../../../dist/web-patches.json");

// 模块按入口所在目录解析相对导入。规则变化时整条导入链切换地址，
// 让浏览器避开旧版 immutable 缓存，规则不变时继续复用已有资源。
static MODULE_PREFIX: LazyLock<String> = LazyLock::new(|| {
    let digest = Sha256::digest(WEB_PATCHES.as_bytes());
    format!(
        "/oc/modules/{:016x}",
        u64::from_be_bytes(digest[..8].try_into().unwrap())
    )
});

pub(super) fn version_modules(html: &str) -> String {
    static SCRIPT: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r#"(?i)(<script\b[^>]*?\s+src\s*=\s*["'])/assets/"#).unwrap()
    });
    SCRIPT
        .replace_all(html, format!("${{1}}{}/assets/", *MODULE_PREFIX))
        .into_owned()
}

// 仅在资源读取阶段去掉当前版本前缀，保留原有的认证、路由和缓存策略。
pub(super) fn module_resource(resource: &str) -> &str {
    resource
        .strip_prefix(MODULE_PREFIX.as_str())
        .filter(|path| path.starts_with("/assets/"))
        .unwrap_or(resource)
}

// 规则随构建产物嵌入。只为发生过替换的脚本生成副本并重新计算缓存标识。
pub(super) fn adapt_web_script(source: &[u8]) -> Option<Vec<u8>> {
    #[derive(serde::Deserialize)]
    struct Patch {
        pattern: String,
        replacement: String,
    }
    static PATCHES: LazyLock<Vec<(Regex, String)>> = LazyLock::new(|| {
        serde_json::from_str::<Vec<Patch>>(WEB_PATCHES)
            .unwrap()
            .into_iter()
            .map(|p| (Regex::new(&p.pattern).unwrap(), p.replacement))
            .collect()
    });
    let mut current = expose_host_initializer(source);
    for (pattern, replacement) in PATCHES.iter() {
        let input = current.as_deref().unwrap_or(source);
        if let std::borrow::Cow::Owned(output) = pattern.replace_all(input, replacement.as_bytes())
        {
            current = Some(output);
        }
    }
    current
}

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
