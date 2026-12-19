// 仅用于测试的上游同步服务器 fixture（不是产品后端！）。
//
// 复用官方核心 anki::sync::http_server::SimpleServer，实现官方 Anki 同步协议
// （/sync/*、/msync/*、/health），供 server/test.mjs 的端到端测试作为真实上游使用。
// 产品后端只有转发服务器 server/relay.mjs，不包含本 fixture。
//
// 环境变量（兼容 TEST_* 与官方 SYNC_*）：
//   TEST_HOST / SYNC_HOST        监听地址，默认 127.0.0.1
//   TEST_PORT / SYNC_PORT        监听端口，默认 27701（0 表示随机端口）
//   TEST_BASE / SYNC_BASE        数据目录，默认 /tmp/anki-upstream-fixture
//   TEST_USER1..N / SYNC_USER1..N  用户，格式 用户名:密码；都未设置时默认 test:test

use std::net::IpAddr;
use std::path::PathBuf;

use anki::sync::http_server::default_ip_header;
use anki::sync::http_server::SimpleServer;
use anki::sync::http_server::SyncServerConfig;
use tracing_subscriber::EnvFilter;

fn env_first(keys: &[&str]) -> Option<String> {
    keys.iter()
        .find_map(|key| std::env::var(key).ok().filter(|value| !value.is_empty()))
}

fn main() {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_target(false)
        .init();

    // SimpleServer 只读取 SYNC_USER1..（连续编号），这里把 TEST_USER* 复制为 SYNC_USER*。
    let mut idx = 1;
    loop {
        let test_key = format!("TEST_USER{idx}");
        let sync_key = format!("SYNC_USER{idx}");
        if std::env::var(&sync_key).is_err() {
            if let Ok(value) = std::env::var(&test_key) {
                std::env::set_var(&sync_key, value);
            }
        }
        if std::env::var(&test_key).is_err() && std::env::var(&sync_key).is_err() {
            break;
        }
        idx += 1;
    }
    if std::env::var("SYNC_USER1").is_err() {
        tracing::warn!("未设置 TEST_USER1/SYNC_USER1，fixture 使用默认测试用户 test:test");
        std::env::set_var("SYNC_USER1", "test:test");
    }

    let host: IpAddr = env_first(&["TEST_HOST", "SYNC_HOST"])
        .unwrap_or_else(|| "127.0.0.1".to_string())
        .parse()
        .expect("invalid TEST_HOST/SYNC_HOST");
    let port: u16 = env_first(&["TEST_PORT", "SYNC_PORT"])
        .unwrap_or_else(|| "27701".to_string())
        .parse()
        .expect("invalid TEST_PORT/SYNC_PORT");
    let base: PathBuf = env_first(&["TEST_BASE", "SYNC_BASE"])
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/tmp/anki-upstream-fixture"));
    std::fs::create_dir_all(&base).expect("unable to create fixture data dir");

    let config = SyncServerConfig {
        host,
        port,
        base_folder: base.clone(),
        ip_header: default_ip_header(),
    };

    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("unable to create tokio runtime");
    rt.block_on(async move {
        let (addr, server_fut) = SimpleServer::make_server(config)
            .await
            .map_err(|err| anyhow_like(format!("{err:?}")))
            .expect("unable to start fixture server");
        tracing::info!("TEST-ONLY upstream sync fixture listening on http://{addr}");
        tracing::info!("fixture data dir: {}", base.display());
        server_fut.await.expect("fixture server runtime error");
    });
}

fn anyhow_like(message: String) -> String {
    message
}
