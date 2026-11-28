mod audio_pipeline;
mod ipc;
mod livekit_bridge;
mod process_pipe;

use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;
use tracing_subscriber::EnvFilter;

use crate::audio_pipeline::{PlayParams, PlaybackHandle, spawn_audio_stream};
use crate::ipc::{WorkerCommand, WorkerEvent};
use crate::livekit_bridge::LivekitBridge;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    if std::env::args().any(|arg| arg == "--help" || arg == "-h") {
        println!("sable-music-rtc: LiveKit/WebRTC audio publisher worker for sable-music-bot");
        return Ok(());
    }

    let _ = rustls::crypto::ring::default_provider().install_default();

    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("info,sable_music_rtc=debug")),
        )
        .init();

    let (event_tx, mut event_rx) = mpsc::unbounded_channel::<WorkerEvent>();
    let writer_task = tokio::spawn(async move {
        let mut stdout = tokio::io::stdout();
        while let Some(event) = event_rx.recv().await {
            let Ok(mut line) = serde_json::to_string(&event) else {
                continue;
            };
            line.push('\n');
            if stdout.write_all(line.as_bytes()).await.is_err() {
                break;
            }
            let _ = stdout.flush().await;
        }
    });

    let mut bridge: Option<LivekitBridge> = None;
    let mut playback: Option<PlaybackHandle> = None;
    let mut lines = BufReader::new(tokio::io::stdin()).lines();

    while let Ok(Some(line)) = lines.next_line().await {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(cmd) = serde_json::from_str::<WorkerCommand>(trimmed) else {
            let _ = event_tx.send(WorkerEvent::Error {
                message: "invalid worker command JSON".to_owned(),
            });
            continue;
        };

        match cmd {
            WorkerCommand::Connect {
                url,
                jwt,
                encrypt_media,
            } => {
                if let Some(handle) = playback.take() {
                    handle.cancel();
                }
                if let Some(prev) = bridge.take() {
                    prev.close().await;
                }
                match LivekitBridge::connect(&url, &jwt, encrypt_media, event_tx.clone()).await {
                    Ok(connected) => {
                        let remote_count = connected.initial_remote_count();
                        bridge = Some(connected);
                        let _ = event_tx.send(WorkerEvent::Ready { remote_count });
                    }
                    Err(error) => {
                        let _ = event_tx.send(WorkerEvent::Error {
                            message: error.to_string(),
                        });
                    }
                }
            }
            WorkerCommand::Key {
                identity,
                key_index,
                key,
                own,
            } => {
                if let Some(active) = &bridge {
                    active.apply_encryption_key(&identity, key_index, &key, own);
                }
            }
            WorkerCommand::Play {
                generation,
                ffmpeg_bin,
                ytdlp_bin,
                ytdlp_args,
                cookies_file,
                stream_url,
                start_ms,
                loudnorm_enabled,
            } => {
                if let Some(handle) = playback.take() {
                    handle.cancel();
                }
                let Some(active) = &bridge else {
                    let _ = event_tx.send(WorkerEvent::TrackEnded {
                        generation,
                        outcome: "failed",
                    });
                    continue;
                };
                let started_tx = event_tx.clone();
                let ended_tx = event_tx.clone();
                playback = Some(spawn_audio_stream(
                    PlayParams {
                        generation,
                        ffmpeg_bin,
                        ytdlp_bin,
                        ytdlp_args,
                        cookies_file,
                        stream_url,
                        start_ms,
                        loudnorm_enabled,
                    },
                    active.audio_source(),
                    move || {
                        let _ = started_tx.send(WorkerEvent::TrackStarted { generation });
                    },
                    move |outcome| {
                        let _ = ended_tx.send(WorkerEvent::TrackEnded {
                            generation,
                            outcome: outcome.as_str(),
                        });
                    },
                ));
            }
            WorkerCommand::Pause { paused } => {
                if let Some(handle) = &playback {
                    handle.set_paused(paused);
                }
            }
            WorkerCommand::Stop => {
                if let Some(handle) = playback.take() {
                    handle.cancel();
                }
            }
            WorkerCommand::Close => break,
        }
    }

    if let Some(handle) = playback.take() {
        handle.cancel();
    }
    if let Some(active) = bridge.take() {
        active.close().await;
    }
    drop(event_tx);
    let _ = writer_task.await;
    Ok(())
}
