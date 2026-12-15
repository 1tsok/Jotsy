//! Files dropped from Explorer: notes among them are copied into the vault.
//!
//! A page only sees a dropped file's name and contents, never its path, and Tauri's own drop
//! handler would turn off the HTML drag and drop Jotsy uses everywhere else. So the page posts
//! the dropped `File` objects themselves to the host (WebView2's
//! `postMessageWithAdditionalObjects`), and WebView2 tells the host where each one lives. A page
//! can't make up such an object for a path of its choice: only a real drop or file dialog can.
//!
//! Request: the string `{"droppedFiles":<id>,"dir":"<vault folder>"}` plus the files. It has to be a string: Tauri's own
//! listener fails on anything else, and WebView2 then skips the listeners after it. Tauri can't
//! read it as a command either and says so in the devtools console, which is harmless. Reply, to the same window:
//! `{ "droppedFiles": <id>, "paths": [<vault path>, …], "error": "…" or null }`.

use tauri::Wry;
use tauri::plugin::{Builder, TauriPlugin};

/// Listens for dropped files in every window, including ones opened later.
pub fn init() -> TauriPlugin<Wry> {
    Builder::new("file-drop")
        .on_webview_ready(|webview| {
            #[cfg(windows)]
            if let Err(e) = windows_impl::listen(&webview) {
                eprintln!("file drops are off: {e}");
            }
            #[cfg(not(windows))]
            let _ = webview;
        })
        .build()
}

#[cfg(windows)]
mod windows_impl {
    use crate::vault;
    use serde_json::{Value, json};
    use std::path::PathBuf;
    use tauri::{AppHandle, Manager, Webview};
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs, ICoreWebView2WebMessageReceivedEventArgs2,
    };
    use webview2_com::{WebMessageReceivedEventHandler, take_pwstr};
    use windows::core::{HSTRING, Interface, PWSTR, Result};

    pub fn listen(webview: &Webview) -> tauri::Result<()> {
        let app = webview.app_handle().clone();
        webview.with_webview(move |platform| {
            let handler = WebMessageReceivedEventHandler::create(Box::new(move |sender, args| {
                let (Some(sender), Some(args)) = (sender, args) else { return Ok(()) };
                let Some((id, dir)) = request(&args)? else { return Ok(()) };
                let (paths, error) = files(&args)
                    .map_err(|e| e.to_string())
                    .and_then(|f| import(&app, &f, &dir))
                    .unwrap_or_else(|e| (Vec::new(), Some(e)));
                let reply = json!({ "droppedFiles": id, "paths": paths, "error": error });
                unsafe { sender.PostWebMessageAsJson(&HSTRING::from(reply.to_string())) }
            }));
            let mut token = 0;
            let added = unsafe {
                platform.controller().CoreWebView2().and_then(|w| w.add_WebMessageReceived(&handler, &mut token))
            };
            if let Err(e) = added {
                eprintln!("file drops are off: {e}");
            }
        })
    }

    fn import(
        app: &AppHandle,
        files: &[PathBuf],
        dir: &str,
    ) -> std::result::Result<(Vec<String>, Option<String>), String> {
        vault::import_dropped(app, &app.state(), files, dir)
    }

    /// The id and folder in a drop request; None for Tauri's own messages, which come through here too.
    fn request(args: &ICoreWebView2WebMessageReceivedEventArgs) -> Result<Option<(u64, String)>> {
        let mut text = PWSTR::null();
        unsafe { args.TryGetWebMessageAsString(&mut text)? };
        let text = take_pwstr(text);
        if !text.starts_with(r#"{"droppedFiles":"#) {
            return Ok(None);
        }
        let request: Value = serde_json::from_str(&text).unwrap_or_default();
        let dir = request["dir"].as_str().unwrap_or_default().to_string();
        Ok(request["droppedFiles"].as_u64().map(|id| (id, dir)))
    }

    /// Where the files sent along with a message live on disk.
    fn files(args: &ICoreWebView2WebMessageReceivedEventArgs) -> Result<Vec<PathBuf>> {
        let mut out = Vec::new();
        unsafe {
            let objects = args.cast::<ICoreWebView2WebMessageReceivedEventArgs2>()?.AdditionalObjects()?;
            let mut count = 0;
            objects.Count(&mut count)?;
            for i in 0..count {
                let Ok(file) = objects.GetValueAtIndex(i).and_then(|o| o.cast::<ICoreWebView2File>()) else { continue };
                let mut path = PWSTR::null();
                file.Path(&mut path)?;
                out.push(PathBuf::from(take_pwstr(path)));
            }
        }
        Ok(out)
    }
}
