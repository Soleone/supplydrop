use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::UpdaterExt;
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

use crate::backend::Backend;

static CHECKING: AtomicBool = AtomicBool::new(false);

struct CheckingGuard;
impl Drop for CheckingGuard {
    fn drop(&mut self) {
        CHECKING.store(false, Ordering::SeqCst);
    }
}

pub fn check(app: &AppHandle, manual: bool) {
    if CHECKING.swap(true, Ordering::SeqCst) {
        if manual {
            let app = app.clone();
            tauri::async_runtime::spawn_blocking(move || {
                message(&app, "An update check or download is already in progress.");
            });
        }
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let _guard = CheckingGuard;
        if let Err(error) = offer(&app, manual).await {
            if manual {
                let app_dialog = app.clone();
                let text = format!("Could not check for updates.\n\n{error}");
                let _ = tauri::async_runtime::spawn_blocking(move || message(&app_dialog, text)).await;
            }
        }
    });
}

fn message(app: &AppHandle, text: impl Into<String>) {
    app.dialog()
        .message(text)
        .title("Supplydrop")
        .blocking_show();
}

async fn offer(app: &AppHandle, manual: bool) -> tauri_plugin_updater::Result<()> {
    if !app.config().plugins.0.contains_key("updater") {
        if manual {
            message(app, "This local build is not connected to an update feed.");
        }
        return Ok(());
    }
    let Some(update) = app
        .updater_builder()
        .timeout(Duration::from_secs(600))
        .build()?
        .check()
        .await?
    else {
        if manual {
            message(app, "You’re on the latest version of Supplydrop.");
        }
        return Ok(());
    };
    if !app.dialog()
        .message(format!("Supplydrop {} is available. Save your work before installing. The app will stop any running import or fetch and restart.", update.version))
        .title("Update Available")
        .buttons(MessageDialogButtons::OkCancelCustom("Update and Restart".into(), "Later".into()))
        .blocking_show() {
        return Ok(());
    }
    let bytes = match update.download(|_, _| {}, || {}).await {
        Ok(bytes) => bytes,
        Err(error) => {
            message(
                app,
                format!("The update could not be downloaded or verified.\n\n{error}"),
            );
            return Ok(());
        }
    };
    app.state::<Backend>().stop();
    // Installing ends the app without the exit event that saves this.
    let _ = app.save_window_state(StateFlags::all());
    if let Err(error) = update.install(bytes) {
        app.dialog()
            .message(format!(
                "Could not install the update. Supplydrop will restart.\n\n{error}"
            ))
            .title("Update Failed")
            .kind(MessageDialogKind::Error)
            .blocking_show();
        app.restart();
    }
    Ok(())
}
