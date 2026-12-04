//! Desktop settings, stored as JSON in the app config folder.
//!
//! Field names and defaults match the Electron shell's `electron-store`
//! schema, because for-web reads and writes this object through
//! `window.desktopConfig`.

use std::{fs, path::PathBuf, sync::Mutex};

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct WindowState {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub is_maximised: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct DesktopConfig {
    pub first_launch: bool,
    pub custom_frame: bool,
    pub minimise_to_tray: bool,
    pub start_minimised_to_tray: bool,
    pub spellchecker: bool,
    pub hardware_acceleration: bool,
    pub discord_rpc: bool,
    pub window_state: WindowState,
}

impl Default for DesktopConfig {
    fn default() -> Self {
        Self {
            first_launch: true,
            custom_frame: true,
            minimise_to_tray: true,
            start_minimised_to_tray: false,
            spellchecker: true,
            hardware_acceleration: true,
            discord_rpc: true,
            window_state: WindowState::default(),
        }
    }
}

pub struct ConfigStore {
    path: PathBuf,
    inner: Mutex<DesktopConfig>,
}

impl ConfigStore {
    pub fn load(dir: PathBuf) -> Self {
        let path = dir.join("config.json");
        let inner = fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        Self { path, inner: Mutex::new(inner) }
    }

    pub fn get(&self) -> DesktopConfig {
        self.inner.lock().unwrap().clone()
    }

    /// Apply a change and write it to disk. Returns the old and new values.
    pub fn update(&self, f: impl FnOnce(&mut DesktopConfig)) -> (DesktopConfig, DesktopConfig) {
        let mut guard = self.inner.lock().unwrap();
        let old = guard.clone();
        f(&mut guard);
        let new = guard.clone();
        drop(guard);
        if old != new {
            self.save_value(&new);
        }
        (old, new)
    }

    /// Change the in-memory value only (for frequent updates like window moves).
    pub fn update_in_memory(&self, f: impl FnOnce(&mut DesktopConfig)) {
        f(&mut self.inner.lock().unwrap());
    }

    pub fn save(&self) {
        let value = self.get();
        self.save_value(&value);
    }

    fn save_value(&self, value: &DesktopConfig) {
        if let Some(parent) = self.path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        match serde_json::to_string_pretty(value) {
            Ok(json) => {
                // write then rename, so a crash never leaves a half-written file
                let tmp = self.path.with_extension("json.tmp");
                if fs::write(&tmp, json).is_ok() {
                    let _ = fs::rename(&tmp, &self.path);
                }
            }
            Err(e) => eprintln!("[config] could not serialise: {e}"),
        }
    }
}

/// Merge a partial config sent by the page (same as Electron's `ipcMain.on("config")`).
pub fn merge(target: &mut DesktopConfig, patch: serde_json::Value) {
    let mut current = serde_json::to_value(&*target).unwrap_or_default();
    if let (Some(cur), Some(p)) = (current.as_object_mut(), patch.as_object()) {
        for (k, v) in p {
            if cur.contains_key(k) {
                cur.insert(k.clone(), v.clone());
            }
        }
    }
    if let Ok(merged) = serde_json::from_value(current) {
        *target = merged;
    }
}
