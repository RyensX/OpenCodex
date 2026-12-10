// Token 与上下文统计的宿主文案随增强模块维护。
pub(crate) fn lookup(id: &str) -> Option<[&'static str; 2]> {
    Some(match id {
        "enhancements.contextDetails.history.segmentTruncated" => [
            "历史日志段早于引用的结束位置",
            "The history log ends before the referenced position",
        ],
        "enhancements.tokenUsage.prices.catalogEmpty" => [
            "价格目录中暂无可用价格",
            "The catalog has no available prices",
        ],
        "enhancements.tokenUsage.prices.invalidBuiltIn" => [
            "内置 Token 价格表无效",
            "The built-in token price table is invalid",
        ],
        _ => return None,
    })
}
