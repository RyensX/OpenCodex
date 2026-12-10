//! 桌面和命令行按实例的访问范围生成同一网页地址。
pub fn access_url(lan: bool, port: u16) -> String {
    // 通过路由选择本机局域网地址，获取失败时仍可从本机访问。
    let host = if lan {
        std::net::UdpSocket::bind("0.0.0.0:0").ok().and_then(|s| {
            s.connect("192.0.2.1:80").ok()?;
            Some(s.local_addr().ok()?.ip())
        })
    } else {
        None
    }
    .unwrap_or(std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST));
    format!("http://{host}:{port}/")
}
