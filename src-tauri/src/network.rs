//! 桌面和命令行按实例的访问范围生成同一网页地址。
use std::net::IpAddr;

#[derive(serde::Serialize)]
pub struct LanAddress {
    ip: String,
    name: String,
}

pub fn lan_addresses() -> Vec<LanAddress> {
    let mut candidates = Vec::new();
    for interface in if_addrs::get_if_addrs().unwrap_or_default() {
        let IpAddr::V4(ip) = interface.ip() else {
            continue;
        };
        if !interface.is_oper_up() || ip.is_loopback() || ip.is_unspecified() {
            continue;
        }
        // 虚拟网卡也可手动选择，仅在默认排序时降低优先级。
        let name = interface.name.to_lowercase();
        let virtual_interface = interface.is_p2p()
            || [
                "utun",
                "tun",
                "tap",
                "wg",
                "docker",
                "veth",
                "br-",
                "virbr",
                "vmnet",
                "vbox",
                "vethernet",
            ]
            .iter()
            .any(|prefix| name.starts_with(prefix))
            || ["vpn", "virtual", "wintun", "tailscale", "wireguard"]
                .iter()
                .any(|part| name.contains(part));
        candidates.push((virtual_interface, !ip.is_private(), ip, interface.name));
    }
    candidates.sort();
    let mut seen = std::collections::HashSet::new();
    candidates
        .into_iter()
        .filter(|(_, _, ip, _)| seen.insert(*ip))
        .map(|(_, _, ip, name)| LanAddress {
            ip: ip.to_string(),
            name,
        })
        .collect()
}

pub fn access_url(addresses: &[LanAddress], preferred: Option<&str>, port: u16) -> String {
    // 地址暂时离线时只切换当前展示，保留配置中的选择。
    let host = addresses
        .iter()
        .find(|a| Some(a.ip.as_str()) == preferred)
        .or_else(|| addresses.first())
        .map_or("127.0.0.1", |a| a.ip.as_str());
    format!("http://{host}:{port}/")
}
