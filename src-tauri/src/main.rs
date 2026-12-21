#![cfg_attr(windows, windows_subsystem = "windows")]

mod app;
mod assets;
mod attachment;
mod auth;
mod cdp;
mod commands;
mod config;
mod encoding;
mod enhancements;
mod error;
mod gateway;
mod headless;
mod launch_log;
mod locale;
mod network;
mod process;
mod release;
use app::AppState;
use config::Store;
use locale::Locale;
use std::{path::PathBuf, sync::Arc};
use tauri::Manager;
// 入口只负责配置位置、运行模式和桌面应用装配。
fn root() -> PathBuf {
    std::env::var_os("OPENCODEX_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            std::env::home_dir()
                .expect(Locale::system().text("launcher.startup.homeMissing"))
                .join(".opencodex")
        })
}
fn main() {
    if std::env::args().any(|a| a == "--headless") {
        headless::run();
        return;
    }
    let system = Locale::system();
    let store = Store::load(root()).unwrap_or_else(|error| {
        panic!(
            "{}: {}",
            system.text("launcher.startup.configReadFailed"),
            error.localized(system)
        )
    });
    let locale = store.config.language.resolve();
    let state = Arc::new(AppState::new(store));
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            app::tray::show(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(state.clone())
        .on_window_event(|window, event| {
            // 关闭主窗口只隐藏界面，显式退出仍由 Exit 统一清理服务。
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() != "main" {
                    return;
                }
                // macOS 隐藏应用后切换为仅在菜单栏常驻的模式。
                #[cfg(target_os = "macos")]
                let hidden = window.app_handle().hide();
                #[cfg(not(target_os = "macos"))]
                let hidden = window.hide();
                if hidden.is_ok() {
                    api.prevent_close();
                    #[cfg(target_os = "macos")]
                    let _ = window
                        .app_handle()
                        .set_activation_policy(tauri::ActivationPolicy::Accessory);
                }
            }
        })
        .setup(move |app| {
            tauri::async_runtime::spawn(state.clone().publish_changes(app.handle().clone()));
            app::tray::install(app.handle(), &state)?;
            tauri::async_runtime::spawn(state.prices.clone().run());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::status,
            attachment::launcher::connect_enhancements,
            app::enhancements::enhancement_reply,
            app::enhancements::increment_counter,
            release::check_release,
            commands::action,
            commands::export_logs
        ])
        .build(tauri::generate_context!())
        .expect(locale.text("launcher.startup.tauriFailed"))
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if matches!(event, tauri::RunEvent::Reopen { .. }) {
                app::tray::show(app);
            }
            if let tauri::RunEvent::Exit = event {
                let state = app.state::<Arc<AppState>>();
                tauri::async_runtime::block_on(state.stop_all());
            }
        });
}
