use std::process::Stdio;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use thiserror::Error;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;

use crate::audio_pipeline::StreamOutcome;
use crate::player::PlayerEvent;

const WORKER_CONNECT_TIMEOUT_SECS: u64 = 25;

#[derive(Debug, Serialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
pub(crate) enum WorkerCommand {
    Connect {
        url: String,
        jwt: String,
        encrypt_media: bool,
    },
    Key {
        identity: String,
        key_index: u8,
        key: String,
        own: bool,
    },
    Play {
        generation: u64,
        ffmpeg_bin: String,
        ytdlp_bin: Option<String>,
        ytdlp_args: Vec<String>,
        cookies_file: Option<String>,
        stream_url: Option<String>,
        start_ms: u64,
        loudnorm_enabled: bool,
    },
    Pause {
        paused: bool,
    },
    Stop,
    Close,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "event", rename_all = "snake_case")]
enum WorkerEvent {
    Ready { remote_count: usize },
    Participants { remote_count: usize },
    TrackStarted { generation: u64 },
    TrackEnded { generation: u64, outcome: String },
    Error { message: String },
    Disconnected,
}

#[derive(Debug, Error)]
pub(crate) enum BridgeError {
    #[error("failed to spawn sable-music-rtc worker: {0}")]
    Spawn(#[from] std::io::Error),
    #[error("sable-music-rtc worker exited before joining call")]
    EarlyExit,
    #[error("timed out waiting for sable-music-rtc to join LiveKit")]
    Timeout,
    #[error("sable-music-rtc reported error: {0}")]
    Worker(String),
}

pub(crate) struct LivekitBridge {
    cmd_tx: mpsc::UnboundedSender<WorkerCommand>,
    remote_count: Arc<AtomicUsize>,
    io_tasks: Vec<tokio::task::JoinHandle<()>>,
    child: tokio::process::Child,
}

impl LivekitBridge {
    pub(crate) async fn connect(
        worker_bin: &str,
        url: &str,
        jwt: &str,
        encrypt_media: bool,
        event_tx: mpsc::UnboundedSender<PlayerEvent>,
    ) -> Result<Self, BridgeError> {
        let mut child = Command::new(worker_bin)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .kill_on_drop(true)
            .spawn()?;

        let mut stdin = child.stdin.take().ok_or(BridgeError::EarlyExit)?;
        let stdout = child.stdout.take().ok_or(BridgeError::EarlyExit)?;
        let mut lines = BufReader::new(stdout).lines();

        let connect_cmd = serde_json::to_string(&WorkerCommand::Connect {
            url: url.to_owned(),
            jwt: jwt.to_owned(),
            encrypt_media,
        })
        .map_err(|err| BridgeError::Worker(err.to_string()))?;
        stdin.write_all(connect_cmd.as_bytes()).await?;
        stdin.write_all(b"\n").await?;
        stdin.flush().await?;

        let initial_remote_count = tokio::time::timeout(
            Duration::from_secs(WORKER_CONNECT_TIMEOUT_SECS),
            wait_for_ready(&mut lines),
        )
        .await
        .map_err(|_| BridgeError::Timeout)??;

        let remote_count = Arc::new(AtomicUsize::new(initial_remote_count));
        let (cmd_tx, mut cmd_rx) = mpsc::unbounded_channel::<WorkerCommand>();

        let writer_task = tokio::spawn(async move {
            while let Some(cmd) = cmd_rx.recv().await {
                let Ok(mut line) = serde_json::to_string(&cmd) else {
                    continue;
                };
                line.push('\n');
                if stdin.write_all(line.as_bytes()).await.is_err() {
                    break;
                }
                let _ = stdin.flush().await;
            }
        });

        let count_ref = remote_count.clone();
        let reader_task = tokio::spawn(async move {
            while let Ok(Some(line)) = lines.next_line().await {
                let Ok(ev) = serde_json::from_str::<WorkerEvent>(line.trim()) else {
                    continue;
                };
                match ev {
                    WorkerEvent::Ready { remote_count }
                    | WorkerEvent::Participants { remote_count } => {
                        count_ref.store(remote_count, Ordering::Release);
                    }
                    WorkerEvent::TrackStarted { generation } => {
                        let _ = event_tx.send(PlayerEvent::TrackStarted { generation });
                    }
                    WorkerEvent::TrackEnded {
                        generation,
                        outcome,
                    } => {
                        let _ = event_tx.send(PlayerEvent::TrackEnded {
                            generation,
                            outcome: StreamOutcome::from_worker_str(&outcome),
                        });
                    }
                    WorkerEvent::Error { message } => {
                        tracing::warn!(%message, "sable-music-rtc worker error");
                    }
                    WorkerEvent::Disconnected => {
                        tracing::info!("sable-music-rtc LiveKit room disconnected");
                        break;
                    }
                }
            }
        });

        Ok(Self {
            cmd_tx,
            remote_count,
            io_tasks: vec![writer_task, reader_task],
            child,
        })
    }

    pub(crate) fn command_sender(&self) -> mpsc::UnboundedSender<WorkerCommand> {
        self.cmd_tx.clone()
    }

    pub(crate) fn send_command(&self, cmd: WorkerCommand) {
        let _ = self.cmd_tx.send(cmd);
    }

    pub(crate) fn remote_participant_count(&self) -> usize {
        self.remote_count.load(Ordering::Acquire)
    }

    pub(crate) fn apply_encryption_key(
        &self,
        identity: &str,
        key_index: u8,
        encoded_key: &str,
        own: bool,
    ) {
        self.send_command(WorkerCommand::Key {
            identity: identity.to_owned(),
            key_index,
            key: encoded_key.to_owned(),
            own,
        });
    }

    pub(crate) async fn close(mut self) {
        let _ = self.cmd_tx.send(WorkerCommand::Close);
        let wait_res =
            tokio::time::timeout(Duration::from_secs(2), self.child.wait()).await;
        if wait_res.is_err() {
            let _ = self.child.kill().await;
        }
        for task in self.io_tasks {
            task.abort();
        }
    }
}

async fn wait_for_ready(
    lines: &mut tokio::io::Lines<BufReader<tokio::process::ChildStdout>>,
) -> Result<usize, BridgeError> {
    while let Ok(Some(line)) = lines.next_line().await {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(ev) = serde_json::from_str::<WorkerEvent>(trimmed) else {
            continue;
        };
        match ev {
            WorkerEvent::Ready { remote_count } => return Ok(remote_count),
            WorkerEvent::Error { message } => return Err(BridgeError::Worker(message)),
            WorkerEvent::Participants { .. }
            | WorkerEvent::TrackStarted { .. }
            | WorkerEvent::TrackEnded { .. }
            | WorkerEvent::Disconnected => {}
        }
    }
    Err(BridgeError::EarlyExit)
}

#[cfg(test)]
mod tests {
    use super::{WorkerCommand, WorkerEvent};

    #[test]
    fn ipc_command_and_event_json_round_trip() {
        let cmd = WorkerCommand::Play {
            generation: 7,
            ffmpeg_bin: "ffmpeg".to_owned(),
            ytdlp_bin: Some("yt-dlp".to_owned()),
            ytdlp_args: vec!["-o".to_owned(), "-".to_owned()],
            cookies_file: None,
            stream_url: None,
            start_ms: 15_000,
            loudnorm_enabled: true,
        };
        let encoded = serde_json::to_string(&cmd).unwrap();
        assert!(encoded.contains("\"cmd\":\"play\""));
        assert!(encoded.contains("\"generation\":7"));

        let started: WorkerEvent =
            serde_json::from_str(r#"{"event":"track_started","generation":7}"#).unwrap();
        assert!(matches!(started, WorkerEvent::TrackStarted { generation: 7 }));

        let ev: WorkerEvent =
            serde_json::from_str(r#"{"event":"track_ended","generation":7,"outcome":"finished"}"#)
                .unwrap();
        assert!(matches!(
            ev,
            WorkerEvent::TrackEnded { generation: 7, ref outcome } if outcome == "finished"
        ));
    }
}
