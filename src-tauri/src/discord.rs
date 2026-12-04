//! Discord Rich Presence, same activity as the Electron shell.

use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};

use discord_rich_presence::{
    activity::{Activity, Assets, Button},
    DiscordIpc, DiscordIpcClient,
};

const CLIENT_ID: &str = "872068124005007420";

#[derive(Default)]
pub struct DiscordRpc {
    enabled: Arc<AtomicBool>,
    started: AtomicBool,
}

impl DiscordRpc {
    pub fn set_enabled(&self, enabled: bool) {
        self.enabled.store(enabled, Ordering::SeqCst);
        if enabled && !self.started.swap(true, Ordering::SeqCst) {
            let flag = self.enabled.clone();
            let _ = thread::Builder::new()
                .name("discord-rpc".into())
                .spawn(move || run(flag));
        }
    }
}

fn activity() -> Activity<'static> {
    Activity::new()
        .state("stoat.chat")
        .details("Chatting with others")
        .assets(Assets::new().large_image("qr").large_text("Join Stoat!"))
        .buttons(vec![Button::new("Join Stoat", "https://stoat.chat/")])
}

fn run(enabled: Arc<AtomicBool>) {
    let mut client: Option<DiscordIpcClient> = None;
    loop {
        if !enabled.load(Ordering::SeqCst) {
            if let Some(mut c) = client.take() {
                let _ = c.clear_activity();
                let _ = c.close();
            }
            thread::sleep(Duration::from_secs(1));
            continue;
        }

        match client.as_mut() {
            None => {
                let mut c = DiscordIpcClient::new(CLIENT_ID);
                if c.connect().is_ok() && c.set_activity(activity()).is_ok() {
                    client = Some(c);
                } else {
                    // Discord not running; try again later
                    thread::sleep(Duration::from_secs(10));
                    continue;
                }
            }
            Some(c) => {
                // refreshing the activity doubles as a health check
                if c.set_activity(activity()).is_err() {
                    let _ = c.close();
                    client = None;
                    continue;
                }
            }
        }

        // wake up regularly so turning it off takes effect quickly
        for _ in 0..30 {
            if !enabled.load(Ordering::SeqCst) {
                break;
            }
            thread::sleep(Duration::from_secs(1));
        }
    }
}
