//! 错误在服务内部携带文案 ID，到界面边界再按当前语言渲染。
use crate::locale::Locale;
use std::{borrow::Cow, fmt};

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Error {
    Message {
        id: &'static str,
        values: Vec<(&'static str, String)>,
    },
    External(String),
}

impl Error {
    pub fn message(id: &'static str) -> Self {
        Self::with_values(id, [])
    }

    pub fn with_values(id: &'static str, values: impl Into<Vec<(&'static str, String)>>) -> Self {
        Self::Message {
            id,
            values: values.into(),
        }
    }

    pub fn localized(&self, locale: Locale) -> Cow<'_, str> {
        match self {
            Self::Message { id, values } if values.is_empty() => locale.text(id).into(),
            Self::Message { id, values } => locale.format(id, values),
            Self::External(detail) => Cow::Borrowed(detail),
        }
    }
}

impl From<String> for Error {
    fn from(detail: String) -> Self {
        Self::External(detail)
    }
}

impl From<&str> for Error {
    fn from(detail: &str) -> Self {
        Self::External(detail.to_owned())
    }
}

impl fmt::Display for Error {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.localized(Locale::system()))
    }
}

impl std::error::Error for Error {}

pub fn err(e: impl fmt::Display) -> Error {
    Error::External(e.to_string())
}
