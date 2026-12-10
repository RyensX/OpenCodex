// 只提取官方初始化信息中的应用版本，其他配置留在宿主上下文。
globalThis.electronBridge?.getSentryInitOptions?.()?.appVersion ?? null
