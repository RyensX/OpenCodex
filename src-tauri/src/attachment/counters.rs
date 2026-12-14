//! 通用计数存储，启动器和无界面模式共享持久化实现。
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::LazyLock,
};

type Counts = HashMap<String, u64>;
// 按配置目录隔离，启动时读取一次，快照与写入共用同一份缓存。
// 写入串行化与快照读取使用不同的锁，磁盘操作期间可读取旧快照。
static COUNTER_WRITE: std::sync::Mutex<()> = std::sync::Mutex::new(());
static COUNTERS: LazyLock<std::sync::Mutex<HashMap<PathBuf, Option<Counts>>>> =
    LazyLock::new(std::sync::Mutex::default);

fn read_counters(root: &Path) -> std::io::Result<Counts> {
    // 仅首次创建允许从零开始，损坏或无法读取的计数文件保留原样。
    match fs::read(root.join("counters.json")) {
        Ok(data) => Ok(serde_json::from_slice(&data)?),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(HashMap::new()),
        Err(error) => Err(error),
    }
}

pub fn load_counters(root: &Path) {
    let _writer = COUNTER_WRITE.lock().unwrap();
    let values = read_counters(root).ok();
    COUNTERS.lock().unwrap().insert(root.to_owned(), values);
}

pub fn counters(root: &Path) -> Option<Counts> {
    COUNTERS.lock().unwrap().get(root).cloned().flatten()
}

fn write_increment(root: &Path, key: &str) -> std::io::Result<()> {
    // 先落盘再发布新值。启动读取失败时仅在写入前重试读取。
    let _writer = COUNTER_WRITE.lock().unwrap();
    let mut values = match counters(root) {
        Some(counts) => counts,
        None => read_counters(root)?,
    };
    *values.entry(key.to_owned()).or_default() += 1;
    let temp = root.join("counters.json.new");
    fs::write(&temp, serde_json::to_vec(&values)?)?;
    fs::rename(temp, root.join("counters.json"))?;
    COUNTERS
        .lock()
        .unwrap()
        .insert(root.to_owned(), Some(values));
    Ok(())
}

pub async fn increment(root: PathBuf, key: String) -> std::io::Result<()> {
    // 同步磁盘操作不占用异步运行时的工作线程。
    tokio::task::spawn_blocking(move || write_increment(&root, &key))
        .await
        .map_err(std::io::Error::other)?
}
