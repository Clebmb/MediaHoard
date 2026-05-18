use indexmap::IndexMap;
use libloading::Library;
use serde::{Deserialize, Serialize};
use std::{
    env,
    fs,
    fs::OpenOptions,
    net::TcpStream,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{mpsc, Mutex},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{image::Image, webview::Color, Manager, WebviewUrl, WebviewWindowBuilder};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri_plugin_libmpv::MpvExt;
use url::Url;
use walkdir::WalkDir;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const MEDIAHOARD_APP_USER_MODEL_ID: &str = "com.mediahoard.desktop";
#[cfg(windows)]
const GOBLIN_PLAYER_APP_USER_MODEL_ID: &str = "com.mediahoard.goblin-player";

const DESKTOP_SERVER_PORT: u16 = 43210;
const DESKTOP_SERVER_HOST: &str = "127.0.0.1";
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

type DesktopResult<T> = Result<T, String>;

struct DesktopServerState {
    child: Mutex<Option<Child>>,
}

struct ActivePlayerWindowState {
    label: Mutex<Option<String>>,
}

#[derive(Serialize)]
struct PickedVideoFile {
    path: String,
    name: String,
    size: u64,
    relative_parent: String,
}

#[derive(Serialize)]
struct PickedVideoDirectory {
    root_name: String,
    files: Vec<PickedVideoFile>,
}

#[derive(Serialize)]
struct PickedExecutable {
    path: String,
    name: String,
}

#[derive(Serialize)]
struct NativeRuntimeCheck {
    path: String,
    exists: bool,
    loadable: bool,
    error: Option<String>,
}

#[derive(Serialize)]
struct LibmpvRuntimeDiagnostics {
    checks: Vec<NativeRuntimeCheck>,
    path_entries: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NativePlayerDebugSnapshot {
    pause: Option<serde_json::Value>,
    time_pos: Option<serde_json::Value>,
    duration: Option<serde_json::Value>,
    aid: Option<serde_json::Value>,
    sid: Option<serde_json::Value>,
    vid: Option<serde_json::Value>,
    track_list: Option<serde_json::Value>,
    media_title: Option<serde_json::Value>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct NativePlayerBootstrapSubtitle {
    url: String,
    #[serde(rename = "label")]
    _label: Option<String>,
    #[serde(rename = "lang")]
    _lang: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NativePlayerBootstrapRequest {
    window_label: String,
    request_headers: Option<std::collections::HashMap<String, String>>,
    force_reinitialize: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StandaloneMpvLaunchRequest {
    playback_url: String,
    title: Option<String>,
    request_headers: Option<std::collections::HashMap<String, String>>,
    subtitles: Option<Vec<NativePlayerBootstrapSubtitle>>,
    resume_time: Option<f64>,
    progress: Option<StandaloneMpvProgressPayload>,
    preferred_language: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct StandaloneMpvProgressPayload {
    storage_key: String,
    item_key: String,
    r#type: String,
    id: String,
    title: String,
    poster: Option<String>,
    episode_id: Option<String>,
    episode_title: Option<String>,
    season: Option<i64>,
    episode: Option<i64>,
    source_index: Option<i64>,
    source_label: Option<String>,
    playback_url: Option<String>,
    request_headers: Option<std::collections::HashMap<String, String>>,
    subtitles: Option<Vec<NativePlayerBootstrapSubtitle>>,
    behavior_hints: Option<serde_json::Value>,
    next_item_key: Option<String>,
    next_episode_id: Option<String>,
    next_episode_title: Option<String>,
    next_season: Option<i64>,
    next_episode: Option<i64>,
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn mpv_property_has_value(
    app: &tauri::AppHandle,
    window_label: &str,
    name: &str,
    format: &str,
) -> bool {
    app
        .mpv()
        .get_property(name.to_string(), format.to_string(), window_label)
        .ok()
        .map(|value| match value {
            serde_json::Value::Null => false,
            serde_json::Value::Array(array) => !array.is_empty(),
            serde_json::Value::String(text) => !text.trim().is_empty(),
            _ => true,
        })
        .unwrap_or(false)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn wait_for_mpv_property(
    app: &tauri::AppHandle,
    window_label: &str,
    name: &str,
    format: &str,
    timeout: Duration,
) -> bool {
    let started = Instant::now();
    while started.elapsed() < timeout {
        if mpv_property_has_value(app, window_label, name, format) {
            return true;
        }

        std::thread::sleep(Duration::from_millis(120));
    }

    false
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn get_mpv_property_snapshot(
    app: &tauri::AppHandle,
    window_label: &str,
    name: &str,
    format: &str,
) -> Option<serde_json::Value> {
    app
        .mpv()
        .get_property(name.to_string(), format.to_string(), window_label)
        .ok()
}

fn is_supported_video_file(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|extension| extension.to_str())
            .map(|extension| extension.to_ascii_lowercase()),
        Some(extension)
            if matches!(extension.as_str(), "mp4" | "mkv" | "webm" | "avi" | "mov" | "m4v")
    )
}

fn file_name_for_path(path: &Path) -> String {
    path.file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("Unknown Video")
        .to_string()
}

fn file_size_for_path(path: &Path) -> u64 {
    fs::metadata(path).map(|metadata| metadata.len()).unwrap_or(0)
}

fn relative_parent_for_path(root: &Path, path: &Path) -> String {
    path.parent()
        .and_then(|parent| parent.strip_prefix(root).ok())
        .map(|relative| relative.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default()
}

fn wait_for_port(host: &str, port: u16, timeout: Duration) -> DesktopResult<()> {
    let started = Instant::now();
    while started.elapsed() < timeout {
        if TcpStream::connect((host, port)).is_ok() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(250));
    }

    Err(format!("Timed out waiting for local app server on {host}:{port}"))
}

fn bundled_resource_path(app: &tauri::AppHandle, relative: &str) -> DesktopResult<PathBuf> {
    app.path()
        .resolve(relative, tauri::path::BaseDirectory::Resource)
        .map_err(|error| error.to_string())
}

fn prepend_native_library_search_paths(app: &tauri::AppHandle) -> DesktopResult<()> {
    let mut candidate_paths: Vec<PathBuf> = Vec::new();

    if let Ok(resource_lib) = bundled_resource_path(app, "lib") {
        candidate_paths.push(resource_lib);
    }

    if let Ok(executable_path) = env::current_exe() {
        if let Some(executable_dir) = executable_path.parent() {
            candidate_paths.push(executable_dir.to_path_buf());
            candidate_paths.push(executable_dir.join("lib"));
        }
    }

    candidate_paths.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("lib"));

    let mut existing_paths = env::split_paths(&env::var_os("PATH").unwrap_or_default()).collect::<Vec<_>>();
    let mut new_paths = candidate_paths
        .into_iter()
        .filter(|path| path.exists())
        .collect::<Vec<_>>();

    new_paths.append(&mut existing_paths);

    let joined_paths = env::join_paths(new_paths)
        .map_err(|error| format!("Failed to configure native library search path: {error}"))?;

    env::set_var("PATH", joined_paths);
    Ok(())
}

fn test_library_load(path: &Path) -> NativeRuntimeCheck {
    let path_string = path.display().to_string();

    if !path.exists() {
        return NativeRuntimeCheck {
            path: path_string,
            exists: false,
            loadable: false,
            error: Some(String::from("File does not exist")),
        };
    }

    let load_result = unsafe { Library::new(path) };

    match load_result {
        Ok(_) => NativeRuntimeCheck {
            path: path_string,
            exists: true,
            loadable: true,
            error: None,
        },
        Err(error) => NativeRuntimeCheck {
            path: path_string,
            exists: true,
            loadable: false,
            error: Some(error.to_string()),
        },
    }
}

#[tauri::command]
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn diagnose_libmpv_runtime(app: tauri::AppHandle) -> LibmpvRuntimeDiagnostics {
    let mut candidate_paths: Vec<PathBuf> = Vec::new();

    if let Ok(resource_lib) = bundled_resource_path(&app, "lib") {
        candidate_paths.push(resource_lib.join("libmpv-wrapper.dll"));
        candidate_paths.push(resource_lib.join("libmpv-2.dll"));
    }

    if let Ok(executable_path) = env::current_exe() {
        if let Some(executable_dir) = executable_path.parent() {
            candidate_paths.push(executable_dir.join("libmpv-wrapper.dll"));
            candidate_paths.push(executable_dir.join("libmpv-2.dll"));
            candidate_paths.push(executable_dir.join("lib").join("libmpv-wrapper.dll"));
            candidate_paths.push(executable_dir.join("lib").join("libmpv-2.dll"));
        }
    }

    candidate_paths.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("lib").join("libmpv-wrapper.dll"));
    candidate_paths.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("lib").join("libmpv-2.dll"));

    let mut deduped = Vec::<PathBuf>::new();
    for path in candidate_paths {
        if !deduped.iter().any(|existing| existing == &path) {
            deduped.push(path);
        }
    }

    LibmpvRuntimeDiagnostics {
        checks: deduped.iter().map(|path| test_library_load(path)).collect(),
        path_entries: env::split_paths(&env::var_os("PATH").unwrap_or_default())
            .map(|path| path.display().to_string())
            .collect(),
    }
}

#[tauri::command]
#[cfg(any(target_os = "android", target_os = "ios"))]
fn diagnose_libmpv_runtime(_app: tauri::AppHandle) -> LibmpvRuntimeDiagnostics {
    LibmpvRuntimeDiagnostics {
        checks: Vec::new(),
        path_entries: Vec::new(),
    }
}

#[tauri::command]
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn get_native_player_debug_snapshot(
    app: tauri::AppHandle,
    window_label: String,
) -> NativePlayerDebugSnapshot {
    NativePlayerDebugSnapshot {
        pause: get_mpv_property_snapshot(&app, &window_label, "pause", "flag"),
        time_pos: get_mpv_property_snapshot(&app, &window_label, "time-pos", "double"),
        duration: get_mpv_property_snapshot(&app, &window_label, "duration", "double"),
        aid: get_mpv_property_snapshot(&app, &window_label, "aid", "int64"),
        sid: get_mpv_property_snapshot(&app, &window_label, "sid", "int64"),
        vid: get_mpv_property_snapshot(&app, &window_label, "vid", "int64"),
        track_list: get_mpv_property_snapshot(&app, &window_label, "track-list", "node"),
        media_title: get_mpv_property_snapshot(&app, &window_label, "media-title", "string"),
    }
}

#[tauri::command]
#[cfg(any(target_os = "android", target_os = "ios"))]
fn get_native_player_debug_snapshot(
    _app: tauri::AppHandle,
    _window_label: String,
) -> NativePlayerDebugSnapshot {
    NativePlayerDebugSnapshot {
        pause: None,
        time_pos: None,
        duration: None,
        aid: None,
        sid: None,
        vid: None,
        track_list: None,
        media_title: None,
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn log_native_player_debug_snapshot(
    app: &tauri::AppHandle,
    window_label: &str,
    stage: &str,
) {
    let snapshot = NativePlayerDebugSnapshot {
        pause: get_mpv_property_snapshot(app, window_label, "pause", "flag"),
        time_pos: get_mpv_property_snapshot(app, window_label, "time-pos", "double"),
        duration: get_mpv_property_snapshot(app, window_label, "duration", "double"),
        aid: get_mpv_property_snapshot(app, window_label, "aid", "int64"),
        sid: get_mpv_property_snapshot(app, window_label, "sid", "int64"),
        vid: get_mpv_property_snapshot(app, window_label, "vid", "int64"),
        track_list: get_mpv_property_snapshot(app, window_label, "track-list", "node"),
        media_title: get_mpv_property_snapshot(app, window_label, "media-title", "string"),
    };

    println!(
        "[native-player] snapshot stage={} window={} payload={}",
        stage,
        window_label,
        serde_json::to_string(&snapshot).unwrap_or_else(|_| String::from("{\"error\":\"snapshot-serialize\"}"))
    );
}

fn resolve_node_runtime(app: &tauri::AppHandle) -> DesktopResult<PathBuf> {
    let file_name = if cfg!(target_os = "windows") { "node.exe" } else { "node" };
    bundled_resource_path(app, &format!("resources/runtime/{file_name}"))
}

fn resolve_server_root(app: &tauri::AppHandle) -> DesktopResult<PathBuf> {
    bundled_resource_path(app, "resources/server")
}

fn start_local_server(app: &tauri::AppHandle) -> DesktopResult<()> {
    let state = app.state::<DesktopServerState>();
    if state.child.lock().map_err(|_| String::from("Desktop server lock poisoned"))?.is_some() {
        return Ok(());
    }

    let node_runtime = resolve_node_runtime(app)?;
    let server_root = resolve_server_root(app)?;
    let server_entry = server_root.join("server.js");

    if !server_entry.exists() {
        return Err(format!("Bundled server entry missing at {}", server_entry.display()));
    }

    let log_dir = app
        .path()
        .app_log_dir()
        .unwrap_or_else(|_| env::temp_dir().join("MediaHoard Beta Preview").join("logs"));
    let _ = fs::create_dir_all(&log_dir);
    let stdout_log = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_dir.join("desktop-server.out.log"))
        .map_err(|error| format!("Failed to open desktop server stdout log: {error}"))?;
    let stderr_log = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_dir.join("desktop-server.err.log"))
        .map_err(|error| format!("Failed to open desktop server stderr log: {error}"))?;

    let mut command = Command::new(node_runtime);
    command
        .arg("server.js")
        .current_dir(server_root)
        .env("PORT", DESKTOP_SERVER_PORT.to_string())
        .env("HOSTNAME", DESKTOP_SERVER_HOST)
        .stdin(Stdio::null())
        .stdout(Stdio::from(stdout_log))
        .stderr(Stdio::from(stderr_log));

    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);

    let child = command.spawn().map_err(|error| format!("Failed to start bundled app server: {error}"))?;
    *state.child.lock().map_err(|_| String::from("Desktop server lock poisoned"))? = Some(child);

    wait_for_port(DESKTOP_SERVER_HOST, DESKTOP_SERVER_PORT, Duration::from_secs(20))
}

#[tauri::command]
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn pick_video_files() -> DesktopResult<Vec<PickedVideoFile>> {
    let selected = rfd::FileDialog::new()
        .add_filter("Video Files", &["mp4", "mkv", "webm", "avi", "mov", "m4v"])
        .set_title("Select video files")
        .pick_files()
        .unwrap_or_default();

    Ok(selected
        .into_iter()
        .filter(|path| is_supported_video_file(path))
        .map(|path| PickedVideoFile {
            path: path.to_string_lossy().to_string(),
            name: file_name_for_path(&path),
            size: file_size_for_path(&path),
            relative_parent: String::new(),
        })
        .collect())
}

#[tauri::command]
#[cfg(any(target_os = "android", target_os = "ios"))]
fn pick_video_files() -> DesktopResult<Vec<PickedVideoFile>> {
    Err(String::from("Picking local video files is only available in the desktop app."))
}

#[tauri::command]
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn pick_video_directory() -> DesktopResult<Option<PickedVideoDirectory>> {
    let Some(root) = rfd::FileDialog::new()
        .set_title("Select a folder to import")
        .pick_folder()
    else {
        return Ok(None);
    };

    let files = WalkDir::new(&root)
        .into_iter()
        .filter_map(Result::ok)
        .map(|entry| entry.into_path())
        .filter(|path| path.is_file() && is_supported_video_file(path))
        .map(|path| PickedVideoFile {
            path: path.to_string_lossy().to_string(),
            name: file_name_for_path(&path),
            size: file_size_for_path(&path),
            relative_parent: relative_parent_for_path(&root, &path),
        })
        .collect();

    Ok(Some(PickedVideoDirectory {
        root_name: file_name_for_path(&root),
        files,
    }))
}

#[tauri::command]
#[cfg(any(target_os = "android", target_os = "ios"))]
fn pick_video_directory() -> DesktopResult<Option<PickedVideoDirectory>> {
    Err(String::from("Picking local video folders is only available in the desktop app."))
}

#[tauri::command]
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn pick_external_player_executable(title: Option<String>) -> DesktopResult<Option<PickedExecutable>> {
    let dialog_title = title.unwrap_or_else(|| String::from("Select player executable"));
    let selected = rfd::FileDialog::new()
        .set_title(dialog_title)
        .pick_file();

    Ok(selected.map(|path| PickedExecutable {
        name: file_name_for_path(&path),
        path: path.to_string_lossy().to_string(),
    }))
}

#[tauri::command]
#[cfg(any(target_os = "android", target_os = "ios"))]
fn pick_external_player_executable(_title: Option<String>) -> DesktopResult<Option<PickedExecutable>> {
    Err(String::from("Picking an external player executable is only available in the desktop app."))
}

#[tauri::command]
fn launch_external_player(executable_path: String, playback_url: String) -> DesktopResult<()> {
    if executable_path.trim().is_empty() {
        return Err(String::from("External player path is empty."));
    }

    if playback_url.trim().is_empty() {
        return Err(String::from("Playback URL is empty."));
    }

    Command::new(&executable_path)
        .arg(playback_url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("Failed to launch external player: {error}"))?;

    Ok(())
}

#[tauri::command]
fn open_external_url(url: String) -> DesktopResult<()> {
    let parsed = Url::parse(&url).map_err(|error| format!("Invalid URL: {error}"))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err(String::from("Only http and https URLs can be opened externally."));
    }

    #[cfg(target_os = "windows")]
    let status = Command::new("cmd")
        .args(["/C", "start", "", parsed.as_str()])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();

    #[cfg(target_os = "macos")]
    let status = Command::new("open")
        .arg(parsed.as_str())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();

    #[cfg(all(unix, not(target_os = "macos")))]
    let status = Command::new("xdg-open")
        .arg(parsed.as_str())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();

    status
        .map_err(|error| format!("Failed to open external URL: {error}"))
        .and_then(|status| {
            if status.success() {
                Ok(())
            } else {
                Err(format!("Failed to open external URL: {status}"))
            }
        })
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn resolve_standalone_mpv_executable(app: &tauri::AppHandle) -> DesktopResult<PathBuf> {
    let executable_names = if cfg!(target_os = "windows") {
        vec!["mpv.exe", "mpv.com", "mpv"]
    } else {
        vec!["mpv"]
    };
    let mut candidates = Vec::<PathBuf>::new();

    for executable_name in &executable_names {
        if let Ok(path) = bundled_resource_path(app, &format!("lib/{executable_name}")) {
            candidates.push(path);
        }
    }

    for path_entry in env::split_paths(&env::var_os("PATH").unwrap_or_default()) {
        for executable_name in &executable_names {
            candidates.push(path_entry.join(executable_name));
        }
    }

    if cfg!(target_os = "windows") {
        candidates.extend([
            PathBuf::from(r"C:\Tools\mpv\mpv.exe"),
            PathBuf::from(r"C:\Tools\mpv\mpv.com"),
            PathBuf::from(r"C:\Program Files\mpv\mpv.exe"),
            PathBuf::from(r"C:\Program Files\mpv\mpv.com"),
            PathBuf::from(r"C:\Program Files (x86)\mpv\mpv.exe"),
            PathBuf::from(r"C:\Program Files (x86)\mpv\mpv.com"),
        ]);
    }

    for candidate in candidates {
        if candidate.exists() {
            return Ok(candidate);
        }
    }

    Err(String::from("mpv executable was not found. Install mpv or add it to PATH."))
}

fn app_storage_file_path() -> PathBuf {
    if let Some(local_app_data) = env::var_os("LOCALAPPDATA") {
        PathBuf::from(local_app_data).join("MediaHoard-EX").join("app-storage.json")
    } else if let Some(home) = env::var_os("HOME") {
        PathBuf::from(home).join(".mediahoard-ex").join("app-storage.json")
    } else {
        env::temp_dir().join("MediaHoard-EX").join("app-storage.json")
    }
}

fn mpv_language_priority(language: Option<&str>) -> Option<String> {
    let normalized = language?.trim().to_ascii_lowercase();
    let codes = match normalized.as_str() {
        "english" | "en" | "eng" => "eng,en,en-us,en-gb",
        "spanish" | "es" | "spa" | "español" => "spa,es,es-es,es-mx",
        "french" | "fr" | "fre" | "fra" => "fre,fra,fr,fr-fr",
        "german" | "de" | "ger" | "deu" => "ger,deu,de,de-de",
        "japanese" | "ja" | "jpn" => "jpn,ja,ja-jp",
        _ => return None,
    };

    Some(format!("{codes},und"))
}

fn merge_playback_progress(progress_file: PathBuf) -> DesktopResult<()> {
    if !progress_file.exists() {
        return Ok(());
    }

    let raw_progress = fs::read_to_string(&progress_file)
        .map_err(|error| format!("Failed to read playback progress: {error}"))?;
    let progress_value = serde_json::from_str::<serde_json::Value>(&raw_progress)
        .map_err(|error| format!("Failed to parse playback progress: {error}"))?;

    let storage_key = progress_value
        .get("storageKey")
        .and_then(|value| value.as_str())
        .ok_or_else(|| String::from("Playback progress is missing storageKey."))?
        .to_string();
    let item_key = progress_value
        .get("itemKey")
        .and_then(|value| value.as_str())
        .ok_or_else(|| String::from("Playback progress is missing itemKey."))?
        .to_string();

    let time = progress_value.get("time").and_then(|value| value.as_f64()).unwrap_or(0.0);
    let duration = progress_value.get("duration").and_then(|value| value.as_f64()).unwrap_or(0.0);
    let is_complete = duration > 0.0 && (time / duration) >= 0.92;

    let storage_file = app_storage_file_path();
    if let Some(parent) = storage_file.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("Failed to create app storage directory: {error}"))?;
    }

    let mut storage = fs::read_to_string(&storage_file)
        .ok()
        .and_then(|raw| serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&raw).ok())
        .unwrap_or_default();

    let mut progress_map = storage
        .get(&storage_key)
        .and_then(|value| value.as_str())
        .and_then(|raw| serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(raw).ok())
        .unwrap_or_default();

    if is_complete
        && progress_value
            .get("nextItemKey")
            .and_then(|value| value.as_str())
            .is_some()
        && progress_value
            .get("nextEpisodeId")
            .and_then(|value| value.as_str())
            .is_some()
    {
        let next_item_key = progress_value
            .get("nextItemKey")
            .and_then(|value| value.as_str())
            .unwrap_or_default()
            .to_string();
        let mut next_progress = progress_value
            .as_object()
            .cloned()
            .unwrap_or_default();
        next_progress.insert("itemKey".to_string(), serde_json::Value::String(next_item_key.clone()));
        if let Some(value) = progress_value.get("nextEpisodeId").cloned() {
            next_progress.insert("episodeId".to_string(), value);
        }
        if let Some(value) = progress_value.get("nextEpisodeTitle").cloned() {
            next_progress.insert("episodeTitle".to_string(), value);
        }
        if let Some(value) = progress_value.get("nextSeason").cloned() {
            next_progress.insert("season".to_string(), value);
        }
        if let Some(value) = progress_value.get("nextEpisode").cloned() {
            next_progress.insert("episode".to_string(), value);
        }
        next_progress.insert("playbackUrl".to_string(), serde_json::Value::Null);
        next_progress.insert("requestHeaders".to_string(), serde_json::Value::Null);
        next_progress.insert("subtitles".to_string(), serde_json::Value::Array(Vec::new()));
        next_progress.insert("behaviorHints".to_string(), serde_json::Value::Null);
        next_progress.insert("time".to_string(), serde_json::Value::from(20.0));
        next_progress.insert("duration".to_string(), serde_json::Value::from(0.0));
        next_progress.insert("updatedAt".to_string(), serde_json::Value::from(
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|duration| duration.as_millis() as u64)
                .unwrap_or(0)
        ));
        next_progress.insert("reason".to_string(), serde_json::Value::String(String::from("next-episode")));
        progress_map.remove(&item_key);
        progress_map.insert(next_item_key, serde_json::Value::Object(next_progress));
    } else if is_complete || time < 20.0 {
        progress_map.remove(&item_key);
    } else {
        progress_map.insert(item_key, progress_value);
    }

    storage.insert(storage_key, serde_json::Value::String(
        serde_json::to_string(&progress_map).map_err(|error| format!("Failed to serialize progress map: {error}"))?
    ));

    fs::write(
        &storage_file,
        serde_json::to_string_pretty(&storage).map_err(|error| format!("Failed to serialize app storage: {error}"))?,
    )
    .map_err(|error| format!("Failed to write app storage: {error}"))?;

    let _ = fs::remove_file(progress_file);
    Ok(())
}

#[tauri::command]
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn launch_standalone_mpv(app: tauri::AppHandle, request: StandaloneMpvLaunchRequest) -> DesktopResult<()> {
    if request.playback_url.trim().is_empty() {
        return Err(String::from("Playback URL is empty."));
    }

    let executable = resolve_standalone_mpv_executable(&app)?;
    let mut command = Command::new(&executable);
    command
        .arg("--no-config")
        .arg("--title=Goblin Player")
        .arg("--force-window=yes")
        .arg("--idle=no")
        .arg("--keep-open=no")
        .arg("--osc=yes")
        .arg("--input-default-bindings=yes")
        .arg("--input-vo-keyboard=yes")
        .arg("--cursor-autohide=1200")
        .arg("--terminal=no")
        .arg("--no-resume-playback");

    if let Ok(config_path) = bundled_resource_path(&app, "resources/mpv/mpv.conf") {
        command.arg(format!("--include={}", config_path.display()));
    }

    if let Ok(input_conf_path) = bundled_resource_path(&app, "resources/mpv/input.conf") {
        command.arg(format!("--input-conf={}", input_conf_path.display()));
    }

    if let Ok(script_path) = bundled_resource_path(&app, "resources/mpv/scripts/goblin-player.lua") {
        command.arg(format!("--script={}", script_path.display()));
    }

    let progress_file = request.progress.as_ref().and_then(|progress| {
        let dir = env::temp_dir().join("MediaHoard-EX").join("mpv-progress");
        fs::create_dir_all(&dir).ok()?;
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .ok()?
            .as_nanos();
        let payload_file = dir.join(format!("payload-{unique}.json"));
        let progress_file = dir.join(format!("progress-{unique}.json"));
        let payload = serde_json::to_string(progress).ok()?;
        fs::write(&payload_file, payload).ok()?;
        command.arg(format!("--script-opts-append=goblin_player-progress_file={}", progress_file.display()));
        command.arg(format!("--script-opts-append=goblin_player-progress_payload_file={}", payload_file.display()));
        Some((progress_file, payload_file))
    });

    if let Some(resume_time) = request.resume_time.filter(|value| value.is_finite() && *value > 5.0) {
        command.arg(format!("--start={resume_time}"));
    }

    if let Some(language_priority) = mpv_language_priority(request.preferred_language.as_deref()) {
        command.arg(format!("--alang={language_priority}"));
        command.arg(format!("--slang={language_priority}"));
    }

    if let Some(title) = request.title.as_deref().filter(|value| !value.trim().is_empty()) {
        command.arg(format!("--force-media-title={title}"));
    }

    if let Some(headers) = request.request_headers {
        let header_fields = headers
            .into_iter()
            .filter(|(_, value)| !value.trim().is_empty())
            .map(|(key, value)| format!("{key}: {value}"))
            .collect::<Vec<_>>()
            .join(",");

        if !header_fields.is_empty() {
            command.arg(format!("--http-header-fields={header_fields}"));
        }
    }

    for subtitle in request.subtitles.unwrap_or_default() {
        if !subtitle.url.trim().is_empty() {
            command.arg(format!("--sub-file={}", subtitle.url));
        }
    }

    let mut child = command
        .arg(request.playback_url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("Failed to launch mpv '{}': {error}", executable.display()))?;

    if let Some((progress_path, payload_path)) = progress_file {
        thread::spawn(move || {
            let _ = child.wait();
            let _ = merge_playback_progress(progress_path);
            let _ = fs::remove_file(payload_path);
        });
    }

    Ok(())
}

#[tauri::command]
#[cfg(any(target_os = "android", target_os = "ios"))]
fn launch_standalone_mpv(_app: tauri::AppHandle, _request: StandaloneMpvLaunchRequest) -> DesktopResult<()> {
    Err(String::from("Standalone mpv playback is only available in the desktop app."))
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn build_main_window(app: &tauri::AppHandle) -> DesktopResult<()> {
    #[cfg(debug_assertions)]
    let url = Url::parse("http://127.0.0.1:3000")
        .map(WebviewUrl::External)
        .map_err(|error| error.to_string())?;

    #[cfg(not(debug_assertions))]
    let url = Url::parse(&format!("http://{DESKTOP_SERVER_HOST}:{DESKTOP_SERVER_PORT}"))
        .map(WebviewUrl::External)
        .map_err(|error| error.to_string())?;

    let builder = WebviewWindowBuilder::new(app, "main", url)
        .title("MediaHoard")
        .min_inner_size(1100.0, 760.0)
        .transparent(true)
        .resizable(true)
        .maximized(true)
        .window_classname("MediaHoardMainWindow");

    #[cfg(target_os = "windows")]
    let builder = builder
        .icon(load_window_icon(app, "icons/mediahoard.ico").map_err(|error| error.to_string())?)
        .map_err(|error| error.to_string())?;

    let window = builder.build().map_err(|error| error.to_string())?;

    #[cfg(windows)]
    set_window_app_user_model_id(&window, MEDIAHOARD_APP_USER_MODEL_ID)
        .map_err(|error| format!("Failed to set MediaHoard taskbar identity: {error}"))?;

    Ok(())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn build_player_window(app: &tauri::AppHandle, label: &str, url: Url) -> DesktopResult<()> {
    println!("[native-player] build_player_window start: label={}, url={}", label, url);

    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
        .title("Goblin Player")
        .inner_size(1440.0, 860.0)
        .min_inner_size(1100.0, 700.0)
        .transparent(true)
        .background_color(Color(0, 0, 0, 0))
        .resizable(true)
        .maximized(true)
        .window_classname("GoblinPlayerWindow");

    #[cfg(target_os = "windows")]
    let builder = builder
        .icon(load_window_icon(app, "icons/goblinicon.ico").map_err(|error| error.to_string())?)
        .map_err(|error| error.to_string())?;

    println!("[native-player] build_player_window building webview: {}", label);
    let window = builder.build().map_err(|error| error.to_string())?;

    #[cfg(windows)]
    set_window_app_user_model_id(&window, GOBLIN_PLAYER_APP_USER_MODEL_ID)
        .map_err(|error| format!("Failed to set Goblin Player taskbar identity: {error}"))?;

    println!("[native-player] build_player_window show: {}", label);
    window.show().map_err(|error| error.to_string())?;

    println!("[native-player] build_player_window focus: {}", label);
    window.set_focus().map_err(|error| error.to_string())?;

    println!("[native-player] build_player_window complete: {}", label);
    Ok(())
}

fn load_window_icon(app: &tauri::AppHandle, relative: &str) -> DesktopResult<Image<'static>> {
    if let Ok(resource_path) = bundled_resource_path(app, relative) {
        if resource_path.exists() {
            return Image::from_path(&resource_path).map_err(|error| error.to_string());
        }
    }

    let manifest_path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(relative);
    Image::from_path(&manifest_path).map_err(|error| {
        format!(
            "Failed to load window icon from '{}' or '{}': {error}",
            relative,
            manifest_path.display()
        )
    })
}

#[cfg(windows)]
fn set_window_app_user_model_id(
    window: &tauri::WebviewWindow,
    app_user_model_id: &str,
) -> windows::core::Result<()> {
    use std::mem::ManuallyDrop;
    use windows::core::PWSTR;
    use windows::Win32::Storage::EnhancedStorage::PKEY_AppUserModel_ID;
    use windows::Win32::System::Com::StructuredStorage::{
        PROPVARIANT, PROPVARIANT_0, PROPVARIANT_0_0, PROPVARIANT_0_0_0,
    };
    use windows::Win32::System::Variant::VT_LPWSTR;
    use windows::Win32::UI::Shell::PropertiesSystem::{
        SHGetPropertyStoreForWindow, IPropertyStore,
    };

    let hwnd = window
        .hwnd()
        .map_err(|error| windows::core::Error::new(windows::core::HRESULT(0x80004005u32 as i32), error.to_string()))?;
    let property_store: IPropertyStore = unsafe { SHGetPropertyStoreForWindow(hwnd)? };

    let mut wide = app_user_model_id.encode_utf16().chain(std::iter::once(0)).collect::<Vec<_>>();
    let prop_variant = ManuallyDrop::new(PROPVARIANT {
        Anonymous: PROPVARIANT_0 {
            Anonymous: ManuallyDrop::new(PROPVARIANT_0_0 {
                vt: VT_LPWSTR,
                wReserved1: 0,
                wReserved2: 0,
                wReserved3: 0,
                Anonymous: PROPVARIANT_0_0_0 {
                    pwszVal: PWSTR(wide.as_mut_ptr()),
                },
            }),
        },
    });

    unsafe {
        property_store.SetValue(&PKEY_AppUserModel_ID, &*prop_variant)?;
        property_store.Commit()
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn wait_for_player_window_close(app: &tauri::AppHandle, label: &str, timeout: Duration) -> DesktopResult<()> {
    let started = Instant::now();
    while started.elapsed() < timeout {
        if app.get_webview_window(label).is_none() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(25));
    }

    Err(format!("Timed out waiting for previous player window '{label}' to close"))
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn native_player_init_profiles() -> Vec<IndexMap<String, serde_json::Value>> {
    let mut software_gpu = IndexMap::new();
    software_gpu.insert(String::from("vo"), serde_json::json!("gpu"));
    software_gpu.insert(String::from("hwdec"), serde_json::json!("no"));
    software_gpu.insert(String::from("gpu-api"), serde_json::json!("d3d11"));
    software_gpu.insert(String::from("mediahoard-skip-window-embedding"), serde_json::json!(true));
    software_gpu.insert(String::from("title"), serde_json::json!("Goblin Player"));
    software_gpu.insert(String::from("keep-open"), serde_json::json!("yes"));
    software_gpu.insert(String::from("force-window"), serde_json::json!("yes"));
    software_gpu.insert(String::from("osc"), serde_json::json!("yes"));
    software_gpu.insert(String::from("input-default-bindings"), serde_json::json!("yes"));
    software_gpu.insert(String::from("input-vo-keyboard"), serde_json::json!("yes"));
    software_gpu.insert(String::from("cursor-autohide"), serde_json::json!(1200));
    software_gpu.insert(String::from("idle"), serde_json::json!("yes"));
    software_gpu.insert(String::from("pause"), serde_json::json!(false));

    let mut software_gpu_auto_api = software_gpu.clone();
    software_gpu_auto_api.shift_remove("gpu-api");

    let mut gpu_next = software_gpu.clone();
    gpu_next.insert(String::from("vo"), serde_json::json!("gpu-next"));

    let mut minimal = IndexMap::new();
    minimal.insert(String::from("vo"), serde_json::json!("gpu"));
    minimal.insert(String::from("hwdec"), serde_json::json!("no"));
    minimal.insert(String::from("mediahoard-skip-window-embedding"), serde_json::json!(true));
    minimal.insert(String::from("title"), serde_json::json!("Goblin Player"));
    minimal.insert(String::from("keep-open"), serde_json::json!("yes"));
    minimal.insert(String::from("force-window"), serde_json::json!("yes"));
    minimal.insert(String::from("idle"), serde_json::json!("yes"));
    minimal.insert(String::from("osc"), serde_json::json!("yes"));
    minimal.insert(String::from("input-default-bindings"), serde_json::json!("yes"));
    minimal.insert(String::from("input-vo-keyboard"), serde_json::json!("yes"));
    minimal.insert(String::from("cursor-autohide"), serde_json::json!(1200));
    minimal.insert(String::from("pause"), serde_json::json!(false));

    vec![software_gpu, software_gpu_auto_api, gpu_next, minimal]
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn native_player_observed_properties() -> IndexMap<String, String> {
    let mut observed_properties = IndexMap::new();
    observed_properties.insert(String::from("pause"), String::from("flag"));
    observed_properties.insert(String::from("time-pos"), String::from("double"));
    observed_properties.insert(String::from("duration"), String::from("double"));
    observed_properties.insert(String::from("volume"), String::from("double"));
    observed_properties.insert(String::from("media-title"), String::from("string"));
    observed_properties.insert(String::from("aid"), String::from("int64"));
    observed_properties.insert(String::from("sid"), String::from("int64"));
    observed_properties.insert(String::from("track-list"), String::from("node"));
    observed_properties
}

#[tauri::command]
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn open_player_window(app: tauri::AppHandle, url: String) -> DesktopResult<()> {
    let parsed_url = Url::parse(&url).map_err(|error| format!("Invalid player URL: {error}"))?;
    println!("[native-player] open_player_window requested: {}", parsed_url);
    let player_window_state = app.state::<ActivePlayerWindowState>();
    let previous_label = player_window_state
        .label
        .lock()
        .map_err(|_| String::from("Active player window state lock poisoned"))?
        .clone();

    if let Some(previous_label) = previous_label {
        if let Err(error) = app.mpv().destroy(&previous_label) {
            println!("[native-player] destroy previous mpv instance failed for '{}': {}", previous_label, error);
        } else {
            println!("[native-player] previous mpv instance cleared for '{}'", previous_label);
        }

        if let Some(existing) = app.get_webview_window(&previous_label) {
            println!("[native-player] destroying existing player window '{}'", previous_label);
            if let Err(error) = existing.destroy() {
                println!("[native-player] destroying existing player window failed for '{}': {}", previous_label, error);
            }
            wait_for_player_window_close(&app, &previous_label, Duration::from_secs(2))?;
        }

        if let Ok(mut active_label) = player_window_state.label.lock() {
            if active_label.as_deref() == Some(previous_label.as_str()) {
                *active_label = None;
            }
        }
    }

    let label_suffix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_nanos();
    let player_label = format!("player-{label_suffix}");
    let (sender, receiver) = mpsc::channel();
    let app_handle = app.clone();
    let player_label_for_build = player_label.clone();
    let parsed_url_for_build = parsed_url.clone();

    app
        .run_on_main_thread(move || {
            let result = build_player_window(&app_handle, &player_label_for_build, parsed_url_for_build);
            let _ = sender.send(result);
        })
        .map_err(|error| error.to_string())?;

    let result = receiver
        .recv()
        .map_err(|error| format!("Player window creation channel failed: {error}"))?;
    match &result {
        Ok(_) => {
            if let Ok(mut active_label) = player_window_state.label.lock() {
                *active_label = Some(player_label.clone());
            }
            println!("[native-player] player window created: {}", player_label);
        }
        Err(error) => {
            println!(
                "[native-player] player window creation failed for '{}': {}",
                player_label,
                error
            );
        }
    }
    result
}

#[tauri::command]
#[cfg(any(target_os = "android", target_os = "ios"))]
fn open_player_window(_app: tauri::AppHandle, _url: String) -> DesktopResult<()> {
    Err(String::from("Goblin Player mpv windows are only available in the desktop app."))
}

#[tauri::command]
fn get_active_player_window_label(app: tauri::AppHandle) -> DesktopResult<Option<String>> {
    app.state::<ActivePlayerWindowState>()
        .label
        .lock()
        .map(|label| label.clone())
        .map_err(|_| String::from("Active player window state lock poisoned"))
}

#[tauri::command]
fn clear_active_player_window_label(
    app: tauri::AppHandle,
    window_label: String,
) -> DesktopResult<()> {
    let player_window_state = app.state::<ActivePlayerWindowState>();
    let mut active_label = player_window_state
        .label
        .lock()
        .map_err(|_| String::from("Active player window state lock poisoned"))?;

    if active_label.as_deref() == Some(window_label.as_str()) {
        *active_label = None;
    }

    Ok(())
}

#[tauri::command]
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn bootstrap_native_player(
    app: tauri::AppHandle,
    request: NativePlayerBootstrapRequest,
) -> DesktopResult<()> {
    println!(
        "[native-player] bootstrap request: label={}, headers={}",
        request.window_label,
        request.request_headers.as_ref().map(|headers| headers.len()).unwrap_or(0),
    );

    let Some(window) = app.get_webview_window(&request.window_label) else {
        return Err(format!("Player window '{}' was not found", request.window_label));
    };

    if let Ok(mut active_label) = app.state::<ActivePlayerWindowState>().label.lock() {
        if active_label.as_deref() != Some(request.window_label.as_str()) {
            println!(
                "[native-player] bootstrap label mismatch: active={:?}, requested={}; updating active label",
                active_label.as_deref(),
                request.window_label
            );
            *active_label = Some(request.window_label.clone());
        }
    }

    window.show().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())?;
    std::thread::sleep(Duration::from_millis(180));

    if request.force_reinitialize {
        if let Err(error) = app.mpv().destroy(&request.window_label) {
            println!(
                "[native-player] bootstrap forced reinitialize destroy skipped for '{}': {}",
                request.window_label,
                error
            );
        } else {
            println!(
                "[native-player] bootstrap forced reinitialize destroyed existing instance for '{}'",
                request.window_label
            );
        }
        std::thread::sleep(Duration::from_millis(120));
    } else if app
        .mpv()
        .get_property("pause".to_string(), "flag".to_string(), &request.window_label)
        .is_ok()
    {
        println!(
            "[native-player] bootstrap reusing existing instance for '{}'",
            request.window_label
        );
        return Ok(());
    }

    let mut last_error: Option<String> = None;

    for (attempt, initial_options) in native_player_init_profiles().into_iter().enumerate() {
        println!(
            "[native-player] bootstrap init attempt {} for '{}'",
            attempt + 1,
            request.window_label
        );
        let config = tauri_plugin_libmpv::MpvConfig {
            initial_options,
            observed_properties: native_player_observed_properties(),
        };

        match app.mpv().init(config, &request.window_label) {
            Ok(_) => {
                println!(
                    "[native-player] bootstrap init ready on attempt {} for '{}'",
                    attempt + 1,
                    request.window_label
                );

                if let Err(error) = app
                    .mpv()
                    .get_property("pause".to_string(), "flag".to_string(), &request.window_label)
                {
                    println!(
                        "[native-player] bootstrap init sanity check failed on attempt {} for '{}': {}",
                        attempt + 1,
                        request.window_label,
                        error
                    );
                    last_error = Some(error.to_string());
                    let _ = app.mpv().destroy(&request.window_label);
                    std::thread::sleep(Duration::from_millis(120));
                    continue;
                }

                println!(
                    "[native-player] bootstrap sanity check passed on attempt {} for '{}'",
                    attempt + 1,
                    request.window_label
                );
                println!(
                    "[native-player] bootstrap complete for '{}'",
                    request.window_label
                );

                return Ok(());
            }
            Err(error) => {
                println!(
                    "[native-player] bootstrap init attempt {} failed for '{}': {}",
                    attempt + 1,
                    request.window_label,
                    error
                );
                last_error = Some(error.to_string());
                let _ = app.mpv().destroy(&request.window_label);
                std::thread::sleep(Duration::from_millis(120));
            }
        }
    }

    Err(last_error.unwrap_or_else(|| String::from("Failed to bootstrap native player")))
}

#[tauri::command]
#[cfg(any(target_os = "android", target_os = "ios"))]
fn bootstrap_native_player(
    _app: tauri::AppHandle,
    _request: NativePlayerBootstrapRequest,
) -> DesktopResult<()> {
    Err(String::from("Native mpv playback is only available in the desktop app."))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|_app, argv, cwd| {
            println!(
                "[native-player] single-instance activation: argv={:?}, cwd={}",
                argv,
                cwd
            );
        }));
    }

    builder = builder.plugin(tauri_plugin_deep_link::init());

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        builder = builder.plugin(tauri_plugin_libmpv::init());
    }

    builder
        .manage(DesktopServerState {
            child: Mutex::new(None),
        })
        .manage(ActivePlayerWindowState {
            label: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            pick_video_files,
            pick_video_directory,
            pick_external_player_executable,
            diagnose_libmpv_runtime,
            get_native_player_debug_snapshot,
            launch_external_player,
            open_external_url,
            launch_standalone_mpv,
            open_player_window,
            get_active_player_window_label,
            clear_active_player_window_label,
            bootstrap_native_player
        ])
        .setup(|app| {
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            {
                #[cfg(not(debug_assertions))]
                start_local_server(app.handle()).map_err(|error| -> Box<dyn std::error::Error> { error.into() })?;

                prepend_native_library_search_paths(app.handle())
                    .map_err(|error| -> Box<dyn std::error::Error> { error.into() })?;
                build_main_window(app.handle()).map_err(|error| -> Box<dyn std::error::Error> { error.into() })?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running MediaHoard desktop");
}
