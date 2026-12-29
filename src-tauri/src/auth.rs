use crate::error::{err, Error, Result};
use argon2::{Argon2, PasswordHash, PasswordVerifier};
use serde::Serialize;
use std::{
    collections::HashMap,
    time::{SystemTime, UNIX_EPOCH},
};
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
}
pub fn token() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}
#[derive(Clone, Serialize)]
pub struct Session {
    pub owner: String,
    pub expires: u64,
}
pub struct Auth {
    pub hash: String,
    uses_default_password: bool,
    session_duration_secs: u64,
    pub sessions: HashMap<String, Session>,
    attempts: HashMap<String, (u64, u32)>,
}
impl Auth {
    pub fn new(hash: String, uses_default_password: bool, session_duration_secs: u64) -> Self {
        Self {
            uses_default_password,
            session_duration_secs,
            hash,
            sessions: HashMap::new(),
            attempts: HashMap::new(),
        }
    }
    pub fn login(&mut self, password: &str, ip: String) -> Result<String> {
        self.attempts.retain(|_, (at, _)| now() - *at < 600);
        let rate = self.attempts.entry(ip.clone()).or_insert((now(), 0));
        if rate.1 >= 8 {
            return Err(Error::message("gateway.auth.errors.tooManyAttempts"));
        }
        rate.1 += 1;
        let parsed = PasswordHash::new(&self.hash).map_err(err)?;
        if (self.uses_default_password && password.len() > 256)
            || Argon2::default()
                .verify_password(password.as_bytes(), &parsed)
                .is_err()
        {
            return Err(Error::message("gateway.auth.errors.invalidPassword"));
        }
        self.attempts.remove(&ip);
        Ok(self.issue_session())
    }
    // 本机免密入口与密码登录共用会话有效期和注销逻辑。
    pub(crate) fn issue_session(&mut self) -> String {
        self.sessions.retain(|_, s| s.expires > now());
        let key = token();
        self.sessions.insert(
            key.clone(),
            Session {
                owner: token(),
                expires: now() + self.session_duration_secs,
            },
        );
        key
    }
    pub fn get(&self, cookie: &str, name: &str) -> Option<Session> {
        let key = cookie
            .split(';')
            .map(str::trim)
            .find_map(|v| v.strip_prefix(&format!("{name}=")))?;
        self.sessions
            .get(key)
            .filter(|s| s.expires > now())
            .cloned()
    }
    pub fn revoke(&mut self, owner: &str) {
        self.sessions.retain(|_, s| s.owner != owner)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn logout_scoped_to_session() {
        let hash = crate::config::password_hash("test-password-2026").unwrap();
        let mut auth = Auth::new(hash, true, 3600);
        let a = auth.login("test-password-2026", "test".into()).unwrap();
        let b = auth.login("test-password-2026", "test".into()).unwrap();
        let owner = auth
            .get(&format!("oc_session={a}"), "oc_session")
            .unwrap()
            .owner;
        auth.revoke(&owner);
        assert!(auth.get(&format!("oc_session={a}"), "oc_session").is_none());
        assert!(auth.get(&format!("oc_session={b}"), "oc_session").is_some());
    }
}
