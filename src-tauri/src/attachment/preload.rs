//! 仅在预加载所在的隔离上下文查找消息入口，适配不同版本的 CDP 作用域表示。
use crate::{
    cdp::{value, Cdp},
    error::Result,
};
use serde_json::{json, Value};

const FIND_PRELOAD: &str = include_str!("../../../src/bridge/preload.js");

async fn from_listener(cdp: &Cdp, isolated: i64, group: &str) -> Result<Option<Value>> {
    // 按消息能力定位监听器，不依赖函数名、打包路径或局部变量名。
    let listener = cdp.call("Runtime.evaluate", json!({
        "contextId":isolated, "objectGroup":group, "includeCommandLineAPI":true,
        "expression":r"getEventListeners(window).message?.map(x=>x.listener).find(fn=>/ipcRenderer|\.invoke\(|\.send\(/.test(String(fn)))"
    })).await?;
    let Some(id) = listener["result"]["objectId"].as_str() else {
        return Ok(None);
    };
    let props = cdp
        .call(
            "Runtime.getProperties",
            json!({"objectId":id,"ownProperties":true}),
        )
        .await?;
    let Some(scopes) = props["internalProperties"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|p| p["name"] == "[[Scopes]]")
        .and_then(|p| p["value"]["objectId"].as_str())
    else {
        return Ok(None);
    };
    let list = cdp
        .call(
            "Runtime.getProperties",
            json!({"objectId":scopes,"ownProperties":true}),
        )
        .await?;
    // 只传入闭包引用，局部对象留在客户端，避免序列化业务数据。
    let args: Vec<_> = list["result"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|item| &item["value"])
        .filter(|v| {
            v["description"]
                .as_str()
                .is_some_and(|s| s.starts_with("Closure"))
        })
        .map(|v| json!({"objectId":v["objectId"]}))
        .collect();
    if args.is_empty() {
        return Ok(None);
    }
    let result = cdp.call("Runtime.callFunctionOn",json!({
        "objectId":id,"objectGroup":group,"arguments":args,"functionDeclaration":FIND_PRELOAD
    })).await?;
    Ok(result["result"]
        .get("objectId")
        .filter(|_| result.get("exceptionDetails").is_none())
        .cloned())
}

pub(super) async fn discover(
    cdp: &Cdp,
    isolated: i64,
    group: &str,
    heap: bool,
) -> Result<Option<(Value, Value)>> {
    let id = if heap {
        // 旧客户端没有相应监听器时沿用原来的对象发现方式。
        let prototype = cdp
            .call(
                "Runtime.evaluate",
                json!({
                    "expression":"Object.prototype","contextId":isolated,"objectGroup":group
                }),
            )
            .await?;
        let heap = cdp
            .call(
                "Runtime.queryObjects",
                json!({
                    "prototypeObjectId":prototype["result"]["objectId"],"objectGroup":group
                }),
            )
            .await?;
        let result = cdp.call("Runtime.callFunctionOn",json!({
            "objectId":heap["objects"]["objectId"],"objectGroup":group,"functionDeclaration":FIND_PRELOAD
        })).await?;
        let Some(id) = result["result"].get("objectId") else {
            return Ok(None);
        };
        id.clone()
    } else {
        let Some(id) = from_listener(cdp, isolated, group).await? else {
            return Ok(None);
        };
        id
    };
    let pinned = cdp.call("Runtime.callFunctionOn",json!({
        "objectId":id,"objectGroup":"oc-live","functionDeclaration":"function(){return this.ipc}"
    })).await?;
    let metadata = value(cdp.call("Runtime.callFunctionOn",json!({
        "objectId":id,"returnByValue":true,"functionDeclaration":"function(){return this.metadata}"
    })).await?)?;
    Ok(Some((pinned, metadata)))
}
