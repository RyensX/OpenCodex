use crate::error::{err, Error, Result};
use crate::locale::{LanguagePreference, Locale};
use argon2::{password_hash::SaltString, Argon2, PasswordHasher};
use rand_core::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    num::NonZeroU32,
    path::{Path, PathBuf},
};
// 构建时从插件清单提取开关，不在宿主维护第二份插件列表。
static ENHANCEMENT_DEFAULTS: std::sync::LazyLock<std::collections::BTreeMap<String, bool>> =
    std::sync::LazyLock::new(|| {
        serde_json::from_str(include_str!("../../dist/enhancement-defaults.json")).unwrap()
    });

// 旧配置缺少有效期时，与新建实例统一使用 24 小时。
pub fn default_session_duration_hours() -> NonZeroU32 {
    NonZeroU32::new(24).unwrap()
}

pub const DEFAULT_INSTANCE_ID: &str = "default";
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Instance {
    pub id: String,
    pub name: String,
    // 旧配置缺少说明时，由启动器按实例类型显示默认文案。
    #[serde(default)]
    pub description: String,
    pub kind: String,
    pub port: u16,
    #[serde(default)]
    pub web_port: u16,
    #[serde(default)]
    pub access_password: Option<String>,
    #[serde(default = "default_session_duration_hours")]
    pub session_duration_hours: NonZeroU32,
    #[serde(default)]
    pub lan: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lan_address: Option<String>,
    pub executable: String,
    pub profile: String,
    pub home: String,
}
impl Instance {
    // 服务端会话与浏览器 Cookie 共用同一换算方式。
    pub fn session_duration_secs(&self) -> u64 {
        u64::from(self.session_duration_hours.get()) * 3600
    }

    // 模型目录与用量记录来自同一个实例的 Codex 工作目录。
    pub fn codex_home(&self) -> PathBuf {
        if self.kind == "custom" {
            PathBuf::from(&self.home)
        } else {
            std::env::home_dir().unwrap_or_default().join(".codex")
        }
    }

    pub fn display_name(&self, locale: Locale) -> &str {
        // 内置实例的默认名称随语言显示，用户保存的名称保持原样。
        if self.id == DEFAULT_INSTANCE_ID && self.name == "Default" {
            locale.text("launcher.instances.defaultName")
        } else {
            &self.name
        }
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub version: u32,
    pub instances: Vec<Instance>,
    pub port: u16,
    pub password_hash: String,
    #[serde(default)]
    pub language: LanguagePreference,
    pub settings: Value,
}
impl Config {
    pub fn runtime_settings(&self) -> Value {
        // 文件保存用户偏好，注入脚本和网页只接收启动器解析出的生效语言。
        let mut settings = self.settings.clone();
        settings["locale"] = json!(self.language.resolve().tag());
        settings
    }
}
pub struct Store {
    pub root: PathBuf,
    pub config: Config,
    pub initial_password: Option<String>,
}
fn initial_web_port() -> Result<u16> {
    // 首次建档时随机选取起点，遇到占用就循环查找范围内的可用端口。
    let start = 20000 + (rand_core::OsRng.next_u32() % 20001) as u16;
    (start..=40000)
        .chain(20000..start)
        .find(|&port| std::net::TcpListener::bind(("127.0.0.1", port)).is_ok())
        .ok_or(Error::message("config.errors.noAvailablePort"))
}

fn available_port(start: u16, used: &std::collections::HashSet<u16>) -> Result<u16> {
    (start.max(1024)..=65535)
        .find(|p| !used.contains(p))
        .ok_or(Error::message("config.errors.noAvailablePort"))
}
pub fn password_hash(value: &str) -> Result<String> {
    if !(12..=256).contains(&value.len()) {
        return Err(Error::message("config.errors.invalidPasswordLength"));
    }
    hash_password(value)
}

pub fn instance_password_hash(value: &str) -> Result<String> {
    // 按 Unicode 字符计数，避免多字节字符提前满足长度要求。
    if value.chars().count() < 6 {
        return Err(Error::message("config.errors.instancePasswordTooShort"));
    }
    hash_password(value)
}

fn hash_password(value: &str) -> Result<String> {
    Argon2::default()
        .hash_password(
            value.as_bytes(),
            &SaltString::generate(&mut rand_core::OsRng),
        )
        .map(|x| x.to_string())
        .map_err(err)
}
impl Store {
    pub fn load(root: PathBuf) -> Result<Self> {
        fs::create_dir_all(&root).map_err(err)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&root, fs::Permissions::from_mode(0o700)).map_err(err)?;
        }
        let path = root.join("instances.json");
        // 新安装与旧版“本机默认模型”共用同一组模型和强度。
        let routing = json!({
            "economy": {"model": "gpt-6.2-sol", "effort": "auto"},
            "balanced": {"model": "gpt-6.3-astra", "effort": "low"},
            "deep": {"model": "gpt-6.3-astra", "effort": "high"}
        });
        let classification = json!({
            "mode": "model", "model": "gpt-6-luna", "effort": "low", "historyCount": 3,
            "fallbackModel": "gpt-6-luna", "fallbackEffort": "low", "showRoute": true
        });
        let (mut config, initial_password): (Config, Option<String>) = if path.exists() {
            (
                serde_json::from_slice(&fs::read(&path).map_err(err)?).map_err(err)?,
                None,
            )
        } else {
            let web_port = initial_web_port()?;
            let password = uuid::Uuid::new_v4().simple().to_string();
            (
                Config {
                    version: 3,
                    instances: vec![Instance {
                        id: DEFAULT_INSTANCE_ID.into(),
                        name: "Default".into(),
                        description: String::new(),
                        kind: "daily".into(),
                        port: 19334,
                        web_port,
                        access_password: None,
                        session_duration_hours: default_session_duration_hours(),
                        lan: false,
                        lan_address: None,
                        executable: String::new(),
                        profile: String::new(),
                        home: String::new(),
                    }],
                    port: web_port,
                    password_hash: password_hash(&password)?,
                    language: LanguagePreference::default(),
                    settings: json!({
                        "enhancements": &*ENHANCEMENT_DEFAULTS,
                        "routing": routing,
                        "classification": classification
                    }),
                },
                Some(password),
            )
        };
        // v2 的单实例网页端口迁移到每个实例；保留旧选中实例的访问地址。
        if config.version == 2 {
            let backup = root.join("instances.v2.backup.json");
            if !backup.exists() {
                fs::copy(&path, &backup).map_err(err)?;
            }

            let old: Value = serde_json::from_slice(&fs::read(&path).map_err(err)?).map_err(err)?;
            let selected = old["selected"].as_str().unwrap_or("daily");
            let mut used: std::collections::HashSet<u16> = config
                .instances
                .iter()
                .flat_map(|i| [i.port, i.web_port])
                .filter(|p| *p > 0)
                .collect();
            let mut order: Vec<usize> = (0..config.instances.len()).collect();
            order.sort_by_key(|n| config.instances[*n].id != selected);
            for n in order {
                if config.instances[n].web_port == 0 {
                    let port = available_port(config.port, &used)?;
                    config.instances[n].web_port = port;
                    used.insert(port);
                }
            }
            config.version = 3;
        }
        // 在旧版端口分配完成后迁移 ID，保留实例配置和用户设置的名称。
        for instance in &mut config.instances {
            // 旧版依赖全局密码的开放实例，需设置独立密码后重新开放。
            if instance.access_password.is_none() {
                instance.lan = false;
            }
            if instance.kind == "daily" && instance.id == "daily" {
                instance.id = DEFAULT_INSTANCE_ID.into();
            }
            if instance.kind == "daily"
                && [
                    "\u{539f}\u{7248}日常 Codex",
                    "本机日常 Codex",
                    "本机ChatGPT",
                ]
                .contains(&instance.name.as_str())
            {
                instance.name = "Default".into();
            }
        }
        // 旧配置缺少新开关时补齐，保留用户已保存的启用或关闭选择。
        if let Some(enhancements) = config.settings["enhancements"].as_object_mut() {
            for (id, enabled) in ENHANCEMENT_DEFAULTS.iter() {
                enhancements.entry(id.as_str()).or_insert(json!(enabled));
            }
        }
        // 只替换旧的空模型及其强度，保留自定义提示语和已指定的模型配置。
        let migrate_model = |settings: &mut Value, defaults: &Value, model: &str, effort: &str| {
            if settings[model] == "" {
                settings[model] = defaults[model].clone();
                settings[effort] = defaults[effort].clone();
            }
        };
        for tier in ["economy", "balanced", "deep"] {
            migrate_model(
                &mut config.settings["routing"][tier],
                &routing[tier],
                "model",
                "effort",
            );
        }
        for (model, effort) in [("model", "effort"), ("fallbackModel", "fallbackEffort")] {
            migrate_model(
                &mut config.settings["classification"],
                &classification,
                model,
                effort,
            );
        }
        let store = Self {
            root,
            config,
            initial_password,
        };
        store.validate()?;
        store.persist()?;
        crate::attachment::load_counters(&store.root);
        Ok(store)
    }
    pub fn validate(&self) -> Result<()> {
        let c = &self.config;
        if c.version != 3
            || c.port < 1024
            || !c.instances.iter().any(|x| x.id == DEFAULT_INSTANCE_ID)
        {
            return Err(Error::message("config.errors.invalidInstances"));
        }
        argon2::PasswordHash::new(&c.password_hash).map_err(err)?;
        for key in ENHANCEMENT_DEFAULTS.keys() {
            if !c.settings["enhancements"][key].is_boolean() {
                return Err(Error::message("config.errors.invalidEnhancement"));
            }
        }
        // 档位强度由模型目录提供，允许保存新模型返回的强度名称。
        for tier in ["economy", "balanced", "deep"] {
            let value = &c.settings["routing"][tier];
            if value["model"].as_str().is_none()
                || value["effort"].as_str().unwrap_or("").trim().is_empty()
            {
                return Err(Error::message("config.errors.invalidRoutingTier"));
            }
        }
        let classifier = &c.settings["classification"];
        if !["model", "local"].contains(&classifier["mode"].as_str().unwrap_or(""))
            || !classifier["showRoute"].is_boolean()
            || !(1..=20).contains(&classifier["historyCount"].as_u64().unwrap_or(0))
        {
            return Err(Error::message("config.errors.invalidClassification"));
        }
        for key in ["model", "fallbackModel"] {
            if classifier[key].as_str().is_none() {
                return Err(Error::message("config.errors.invalidClassifierModel"));
            }
        }
        let efforts = ["auto", "none", "minimal", "low", "medium", "high", "xhigh"];
        for key in ["effort", "fallbackEffort"] {
            if !efforts.contains(&classifier[key].as_str().unwrap_or("")) {
                return Err(Error::message("config.errors.invalidClassificationEffort"));
            }
        }
        let mut ids = std::collections::HashSet::new();
        let mut ports = std::collections::HashSet::new();
        for i in &c.instances {
            if i.lan && i.access_password.is_none() {
                return Err(Error::message("config.errors.instancePasswordTooShort"));
            }
            if !ids.insert(&i.id)
                || !ports.insert(i.port)
                || !ports.insert(i.web_port)
                || i.port < 1024
                || i.web_port < 1024
                || i.name.trim().is_empty()
            {
                return Err(Error::message("config.errors.invalidInstanceFields"));
            }
            if i.kind == "custom" {
                uuid::Uuid::parse_str(&i.id).map_err(err)?;
                let base = self.root.join("instances").join(&i.id);
                if Path::new(&i.profile) != base.join("profile")
                    || Path::new(&i.home) != base.join("home")
                {
                    return Err(Error::message("config.errors.instanceRequiresOwnDirectory"));
                }
            } else if i.kind != "daily"
                || i.id != DEFAULT_INSTANCE_ID
                || !i.profile.is_empty()
                || !i.home.is_empty()
            {
                return Err(Error::message("config.errors.invalidDefaultInstance"));
            }
        }
        Ok(())
    }
    pub fn persist(&self) -> Result<()> {
        self.validate()?;
        let temp = self.root.join("instances.json.new");
        fs::write(&temp, serde_json::to_vec_pretty(&self.config).map_err(err)?).map_err(err)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&temp, fs::Permissions::from_mode(0o600)).map_err(err)?;
        }
        fs::rename(temp, self.root.join("instances.json")).map_err(err)
    }
    pub fn instance(&self, id: &str) -> Result<Instance> {
        self.config
            .instances
            .iter()
            .find(|i| i.id == id)
            .cloned()
            .ok_or(Error::message("launcher.instances.errors.notFound"))
    }
    pub fn add(
        &mut self,
        name: String,
        description: String,
        port: Option<u16>,
        web_port: Option<u16>,
        executable: String,
        access_password: Option<String>,
        session_duration_hours: NonZeroU32,
    ) -> Result<Instance> {
        let id = uuid::Uuid::new_v4().to_string();
        let mut used: std::collections::HashSet<u16> = self
            .config
            .instances
            .iter()
            .flat_map(|i| [i.port, i.web_port])
            .collect();
        // 先预留手填端口，再为留空的字段分配，避免同一实例的两个端口冲突。
        used.extend(web_port);
        let port = match port {
            Some(port) => port,
            None => available_port(19335, &used)?,
        };
        used.insert(port);
        let web_port = match web_port {
            Some(port) => port,
            None => available_port(self.config.port, &used)?,
        };
        let base = self.root.join("instances").join(&id);
        let item = Instance {
            id,
            name,
            description,
            kind: "custom".into(),
            port,
            web_port,
            access_password,
            session_duration_hours,
            lan: false,
            lan_address: None,
            executable,
            profile: base.join("profile").to_string_lossy().into(),
            home: base.join("home").to_string_lossy().into(),
        };
        let old = self.config.clone();
        self.config.instances.push(item.clone());
        if let Err(e) = self.persist() {
            self.config = old;
            return Err(e);
        }
        Ok(item)
    }
    // 保留字段解析和保存顺序，调用方只处理运行时变化。
    pub fn edit(&mut self, id: &str, p: &Value) -> Result<bool> {
        let mut next = self.config.clone();
        let i = next
            .instances
            .iter_mut()
            .find(|i| i.id == id)
            .ok_or(Error::message("launcher.instances.errors.notFound"))?;
        let previous = i.clone();
        if let Some(password) = p["password"].as_str().filter(|v| !v.is_empty()) {
            i.access_password = Some(instance_password_hash(password)?);
        }
        if let Some(hours) = p.get("sessionDurationHours") {
            i.session_duration_hours = NonZeroU32::deserialize(hours).map_err(err)?;
        }
        if let Some(lan) = p["lan"].as_bool() {
            i.lan = lan;
        }
        // 仅改变展示地址，沿用当前网关和已有连接。
        if let Some(address) = p["lanAddress"].as_str() {
            i.lan_address = Some(address.into());
        }
        i.name = p["name"].as_str().unwrap_or(&i.name).into();
        if let Some(description) = p["description"].as_str() {
            i.description = description.into();
        }
        if let Some(port) = p["port"].as_u64() {
            i.port = u16::try_from(port).map_err(err)?;
        }
        if let Some(port) = p["webPort"].as_u64() {
            i.web_port = u16::try_from(port).map_err(err)?;
        }
        if let Some(executable) = p["executable"].as_str() {
            i.executable = executable.into();
        }
        let changed = i.access_password != previous.access_password
            || i.session_duration_hours != previous.session_duration_hours
            || i.lan != previous.lan
            || i.web_port != previous.web_port
            || i.port != previous.port
            || i.executable != previous.executable;
        self.replace(next)?;
        Ok(changed)
    }
    // 保留字段解析和保存顺序，调用方只处理运行时变化。
    pub fn save(&mut self, p: &Value) -> Result<bool> {
        let mut next = self.config.clone();
        // 全局端口仅作为新建实例的起始分配值，已有实例由各自网页端口控制。
        if let Some(port) = p["port"].as_u64() {
            next.port = u16::try_from(port).map_err(err)?;
        }
        if let Some(settings) = p.get("settings") {
            next.settings = settings.clone();
        }
        if let Some(language) = p.get("language") {
            // 语言单独保存，增强面板的待保存草稿不会覆盖它。
            next.language = serde_json::from_value(language.clone())
                .map_err(|_| Error::message("launcher.settings.errors.unsupportedLanguage"))?;
        }
        let password_changed = p["password"].as_str().filter(|s| !s.is_empty());
        if let Some(password) = password_changed {
            next.password_hash = password_hash(password)?;
        }
        let restart = next.password_hash != self.config.password_hash;
        self.replace(next)?;
        if password_changed.is_some() {
            self.initial_password = None;
        }
        Ok(restart)
    }
    // 数据目录清理由应用层完成；配置记录继续在落盘失败时恢复。
    pub fn remove(&mut self, id: &str) -> Result<()> {
        let old = self.config.clone();
        self.config.instances.retain(|i| i.id != id);
        if let Err(e) = self.persist() {
            self.config = old;
            return Err(e);
        }
        Ok(())
    }
    // 配置替换集中执行原有的验证、原子保存和内存回滚。
    fn replace(&mut self, next: Config) -> Result<()> {
        let old = std::mem::replace(&mut self.config, next);
        if let Err(e) = self.persist() {
            self.config = old;
            return Err(e);
        }
        Ok(())
    }
    pub fn public(&self) -> Value {
        let mut value = serde_json::to_value(&self.config).unwrap();
        value.as_object_mut().unwrap().remove("passwordHash");
        for instance in value["instances"].as_array_mut().unwrap() {
            // 启动器只需知道切换开放时是否需要先设密。
            let password = instance.as_object_mut().unwrap().remove("accessPassword");
            instance["hasAccessPassword"] = json!(password.is_some_and(|v| v.is_string()));
        }
        // 启动器显示读取异常，计数更新失败时由实例日志记录具体原因。
        value["counters"] = json!(crate::attachment::counters(&self.root));
        value["defaultSessionDurationHours"] = json!(default_session_duration_hours());
        value["initialPassword"] = json!(self.initial_password);
        value["locale"] = json!(self.config.language.resolve().tag());
        value
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn file_download_setting_migrates_and_keeps_user_choice() {
        // 旧配置首次载入启用新功能，之后保留用户关闭状态。
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut store = Store::load(root.clone()).unwrap();
        assert_eq!(
            store.config.settings["enhancements"]["localFileDownload"],
            true
        );
        store.config.settings["enhancements"]
            .as_object_mut()
            .unwrap()
            .remove("localFileDownload");
        fs::write(
            root.join("instances.json"),
            serde_json::to_vec(&store.config).unwrap(),
        )
        .unwrap();
        let mut migrated = Store::load(root.clone()).unwrap();
        assert_eq!(
            migrated.config.settings["enhancements"]["localFileDownload"],
            true
        );
        migrated.config.settings["enhancements"]["localFileDownload"] = json!(false);
        migrated.persist().unwrap();
        assert_eq!(
            Store::load(root.clone()).unwrap().config.settings["enhancements"]["localFileDownload"],
            false
        );
        migrated.config.settings["enhancements"]["localFileDownload"] = json!("invalid");
        assert!(migrated.validate().is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn migrates_v2_ports_without_losing_account_directories() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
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
        let mut old = serde_json::to_value(&store.config).unwrap();
        old["version"] = json!(2);
        old["instances"][0]["id"] = json!("daily");
        old["selected"] = json!(a.id);
        old["port"] = json!(19520);
        for i in old["instances"].as_array_mut().unwrap() {
            i.as_object_mut().unwrap().remove("webPort");
        }
        fs::write(
            root.join("instances.json"),
            serde_json::to_vec(&old).unwrap(),
        )
        .unwrap();
        let migrated = Store::load(root.clone()).unwrap();
        assert_eq!(migrated.config.version, 3);
        assert_eq!(migrated.instance(&a.id).unwrap().web_port, 19520);
        assert_eq!(migrated.instance(&a.id).unwrap().home, a.home);
        assert_ne!(
            migrated.instance(DEFAULT_INSTANCE_ID).unwrap().web_port,
            19520
        );
        assert!(root.join("instances.v2.backup.json").exists());
        let mut invalid = migrated;
        invalid.config.instances[1].web_port = invalid.config.instances[0].port;
        assert!(invalid.validate().is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn instances_are_isolated() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut store = Store::load(root.clone()).unwrap();
        let a = store
            .add(
                "工作".into(),
                String::new(),
                None,
                None,
                String::new(),
                None,
                default_session_duration_hours(),
            )
            .unwrap();
        let b = store
            .add(
                "个人".into(),
                String::new(),
                None,
                None,
                String::new(),
                None,
                default_session_duration_hours(),
            )
            .unwrap();
        assert_ne!(a.home, b.home);
        assert_ne!(a.profile, b.profile);
        assert_ne!(a.port, b.port);
        assert_eq!(Store::load(root.clone()).unwrap().config.instances.len(), 3);
        assert!(store.public().get("passwordHash").is_none());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn edits_keep_restart_rules_and_rollback_failed_persistence() {
        // 使用独立目录验证实际落盘结果，覆盖从命令层移入 Store 的更新路径。
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut store = Store::load(root.clone()).unwrap();
        let item = store
            .add(
                "Work".into(),
                String::new(),
                None,
                None,
                String::new(),
                None,
                default_session_duration_hours(),
            )
            .unwrap();
        assert!(!store.edit(&item.id, &json!({"name":"Renamed"})).unwrap());
        assert!(store
            .edit(&item.id, &json!({"lan":true,"password":"test-password"}))
            .unwrap());
        assert!(!store.save(&json!({"port":19600})).unwrap());
        let previous = serde_json::to_value(&store.config).unwrap();
        let saved = fs::read(root.join("instances.json")).unwrap();
        assert!(store.edit(&item.id, &json!({"port":19334})).is_err());
        assert_eq!(serde_json::to_value(&store.config).unwrap(), previous);
        assert_eq!(fs::read(root.join("instances.json")).unwrap(), saved);
        // 临时目标不可写时，编辑、全局保存和移除都恢复内存中的原记录。
        fs::create_dir(root.join("instances.json.new")).unwrap();
        assert!(store.edit(&item.id, &json!({"name":"Failed"})).is_err());
        assert_eq!(serde_json::to_value(&store.config).unwrap(), previous);
        assert!(store.save(&json!({"port":19601})).is_err());
        assert_eq!(serde_json::to_value(&store.config).unwrap(), previous);
        assert!(store.remove(&item.id).is_err());
        assert_eq!(serde_json::to_value(&store.config).unwrap(), previous);
        assert_eq!(fs::read(root.join("instances.json")).unwrap(), saved);
        fs::remove_dir_all(root).unwrap();
    }
}
