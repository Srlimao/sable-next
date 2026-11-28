use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Instant;

use parking_lot::Mutex;
use tokio::sync::mpsc;

use crate::livekit_bridge::{LivekitBridge, WorkerCommand};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum StreamOutcome {
    Finished,
    Cancelled,
    Failed,
}

impl StreamOutcome {
    pub(crate) fn from_worker_str(value: &str) -> Self {
        match value {
            "finished" => Self::Finished,
            "cancelled" => Self::Cancelled,
            _ => Self::Failed,
        }
    }
}

pub(crate) struct PlayCommandParams {
    pub(crate) generation: u64,
    pub(crate) ffmpeg_bin: String,
    pub(crate) ytdlp_bin: Option<String>,
    pub(crate) ytdlp_args: Vec<String>,
    pub(crate) cookies_file: Option<String>,
    pub(crate) stream_url: Option<String>,
    pub(crate) start_ms: u64,
    pub(crate) loudnorm_enabled: bool,
}

#[derive(Clone)]
pub(crate) struct PlaybackHandle {
    paused: Arc<AtomicBool>,
    base_ms: Arc<AtomicU64>,
    started_at: Arc<Mutex<Option<Instant>>>,
    cmd_tx: mpsc::UnboundedSender<WorkerCommand>,
}

impl PlaybackHandle {
    pub(crate) fn mark_started(&self) {
        let mut guard = self.started_at.lock();
        if guard.is_none() && !self.paused.load(Ordering::Acquire) {
            *guard = Some(Instant::now());
        }
    }

    pub(crate) fn set_paused(&self, paused: bool) {
        let was_paused = self.paused.swap(paused, Ordering::AcqRel);
        if was_paused != paused {
            let mut guard = self.started_at.lock();
            if paused {
                if let Some(started) = guard.take() {
                    let elapsed = u64::try_from(started.elapsed().as_millis()).unwrap_or(0);
                    self.base_ms.fetch_add(elapsed, Ordering::AcqRel);
                }
            } else {
                *guard = Some(Instant::now());
            }
        }
        let _ = self.cmd_tx.send(WorkerCommand::Pause { paused });
    }

    pub(crate) fn position_ms(&self) -> u64 {
        let base = self.base_ms.load(Ordering::Acquire);
        if self.paused.load(Ordering::Acquire) {
            return base;
        }
        let elapsed = self
            .started_at
            .lock()
            .map_or(0, |started| u64::try_from(started.elapsed().as_millis()).unwrap_or(0));
        base.saturating_add(elapsed)
    }

    pub(crate) fn cancel(&self) {
        let _ = self.cmd_tx.send(WorkerCommand::Stop);
    }
}

pub(crate) fn spawn_audio_stream(
    bridge: &LivekitBridge,
    params: PlayCommandParams,
) -> PlaybackHandle {
    let start_ms = params.start_ms;
    bridge.send_command(WorkerCommand::Play {
        generation: params.generation,
        ffmpeg_bin: params.ffmpeg_bin,
        ytdlp_bin: params.ytdlp_bin,
        ytdlp_args: params.ytdlp_args,
        cookies_file: params.cookies_file,
        stream_url: params.stream_url,
        start_ms,
        loudnorm_enabled: params.loudnorm_enabled,
    });

    PlaybackHandle {
        paused: Arc::new(AtomicBool::new(false)),
        base_ms: Arc::new(AtomicU64::new(start_ms)),
        started_at: Arc::new(Mutex::new(None)),
        cmd_tx: bridge.command_sender(),
    }
}
