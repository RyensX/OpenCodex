mod catalog;

use regex::{Captures, Regex};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::sync::OnceLock;

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
pub enum LanguagePreference {
    #[default]
    #[serde(rename = "system")]
    System,
    #[serde(rename = "zh-CN")]
    Chinese,
    #[serde(rename = "en")]
    English,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Locale {
    Chinese,
    English,
}

impl LanguagePreference {
    pub fn resolve(self) -> Locale {
        match self {
            Self::System => Locale::system(),
            Self::Chinese => Locale::Chinese,
            Self::English => Locale::English,
        }
    }
}

impl Locale {
    pub fn system() -> Self {
        // 启动器与各实例共用本次启动时的系统语言，远程设备不参与选择。
        static SYSTEM: OnceLock<Locale> = OnceLock::new();
        *SYSTEM.get_or_init(system_locale)
    }

    pub fn from_tag(tag: &str) -> Self {
        match tag.split(['-', '_', '.', '@']).next() {
            Some(language) if language.eq_ignore_ascii_case("zh") => Self::Chinese,
            _ => Self::English,
        }
    }

    pub fn tag(self) -> &'static str {
        match self {
            Self::Chinese => "zh-CN",
            Self::English => "en",
        }
    }

    pub fn text(self, id: &str) -> &str {
        let index = match self {
            Self::Chinese => 0,
            Self::English => 1,
        };
        catalog::lookup(id).map_or(id, |messages| messages[index])
    }

    pub fn format<'a>(self, id: &'a str, values: &[(&str, impl AsRef<str>)]) -> Cow<'a, str> {
        // 一次替换模板中的占位符，路径和错误详情里的花括号会按原样显示。
        static PLACEHOLDERS: OnceLock<Regex> = OnceLock::new();
        let placeholders = PLACEHOLDERS.get_or_init(|| Regex::new(r"\{([A-Za-z]\w*)\}").unwrap());
        placeholders.replace_all(self.text(id), |captures: &Captures<'_>| {
            values
                .iter()
                .find(|(key, _)| *key == &captures[1])
                .map_or_else(
                    || captures[0].to_owned(),
                    |(_, value)| value.as_ref().to_owned(),
                )
        })
    }
}

#[cfg(target_os = "macos")]
fn system_locale() -> Locale {
    // 首选语言反映系统显示语言，系统地区格式可以与它不同。
    objc2_foundation::NSLocale::preferredLanguages()
        .firstObject()
        .map_or(Locale::English, |tag| Locale::from_tag(&tag.to_string()))
}

#[cfg(windows)]
fn system_locale() -> Locale {
    use windows_sys::Win32::Globalization::GetUserDefaultUILanguage;

    // LANGID 的低 10 位是主语言 ID，涵盖各地区的中文显示语言。
    let language = unsafe { GetUserDefaultUILanguage() } & 0x03ff;
    Locale::from_tag(if language == 0x04 { "zh" } else { "en" })
}

#[cfg(not(any(target_os = "macos", windows)))]
fn system_locale() -> Locale {
    let tag = ["LC_ALL", "LC_MESSAGES", "LANG"]
        .into_iter()
        .filter_map(|name| std::env::var(name).ok())
        .find(|value| !value.is_empty())
        .unwrap_or_default();
    Locale::from_tag(&tag)
}
