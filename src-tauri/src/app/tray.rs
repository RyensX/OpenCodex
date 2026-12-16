//! 桌面托盘只负责展示和转发操作，实例生命周期由 AppState 管理。
use super::AppState;
use serde_json::json;
use std::sync::Arc;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

const TRAY: &str = "opencodex";

pub fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        // macOS 先恢复 Dock 图标，再显示应用并聚焦主窗口。
        #[cfg(target_os = "macos")]
        {
            let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
            let _ = app.show();
        }
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

async fn menu(app: &AppHandle, state: &AppState) -> tauri::Result<Menu<tauri::Wry>> {
    let (locale, instances) = {
        let store = state.store.lock().await;
        (
            store.config.language.resolve(),
            store.config.instances.clone(),
        )
    };
    let running = state
        .running
        .lock()
        .await
        .keys()
        .cloned()
        .collect::<Vec<_>>();
    let menu = Menu::new(app)?;
    menu.append(&MenuItem::with_id(
        app,
        "tray.show",
        locale.text("launcher.tray.show"),
        true,
        None::<&str>,
    )?)?;
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    let group = Submenu::new(app, locale.text("launcher.tray.instances"), true)?;
    for instance in instances {
        let name = instance.display_name(locale).replace('&', "&&");
        let item = Submenu::new(app, name, true)?;
        let active = running.contains(&instance.id);
        let stop = if instance.kind == "daily" {
            "launcher.tray.disconnect"
        } else {
            "launcher.tray.stop"
        };
        for (action, label, enabled) in [
            ("launch", "launcher.tray.start", !active),
            ("disconnect", stop, active),
        ] {
            item.append(&MenuItem::with_id(
                app,
                format!("tray.{action}.{}", instance.id),
                locale.text(label),
                enabled,
                None::<&str>,
            )?)?;
        }
        group.append(&item)?;
    }
    menu.append(&group)?;
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&MenuItem::with_id(
        app,
        "tray.quit",
        locale.text("launcher.tray.quit"),
        true,
        None::<&str>,
    )?)?;
    Ok(menu)
}

pub async fn refresh(app: &AppHandle, state: &AppState) {
    if let Some(tray) = app.tray_by_id(TRAY) {
        if let Err(error) = menu(app, state).await.and_then(|m| tray.set_menu(Some(m))) {
            eprintln!("OpenCodex tray: {error}");
        }
    }
}

pub fn install(app: &AppHandle, state: &AppState) -> tauri::Result<()> {
    let menu = tauri::async_runtime::block_on(menu(app, state))?;
    TrayIconBuilder::with_id(TRAY)
        .icon(app.default_window_icon().unwrap().clone())
        .tooltip("OpenCodex")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show(tray.app_handle());
            }
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray.show" => show(app),
            "tray.quit" => app.exit(0),
            key => {
                if let Some((action @ ("launch" | "disconnect"), id)) =
                    key.strip_prefix("tray.").and_then(|s| s.split_once('.'))
                {
                    tauri::async_runtime::spawn(run(app.clone(), action.to_owned(), id.to_owned()));
                }
            }
        })
        .build(app)?;
    Ok(())
}

async fn run(app: AppHandle, action: String, id: String) {
    let state = app.state::<Arc<AppState>>();
    let mut payload = json!({"id": id});
    loop {
        match state
            .execute(app.clone(), action.clone(), Some(payload.clone()))
            .await
        {
            Ok(value) => {
                // 保留后端返回的进程身份，确认期间进程变化时重新询问。
                let Some(confirm) = value.get("confirmation") else {
                    return;
                };
                if !app
                    .dialog()
                    .message(confirm["message"].as_str().unwrap())
                    .title(confirm["title"].as_str().unwrap())
                    .buttons(MessageDialogButtons::OkCancel)
                    .blocking_show()
                {
                    return;
                }
                payload["confirmation"] = confirm.clone();
            }
            Err(error) => {
                let locale = state.locale().await;
                app.dialog()
                    .message(error.localized(locale).into_owned())
                    .show(|_| {});
                return;
            }
        }
    }
}
