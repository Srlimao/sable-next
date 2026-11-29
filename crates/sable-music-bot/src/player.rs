use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use sable_core::Core;
use sable_core::protocol::CallSessionId;
use sable_core::ruma::OwnedRoomId;
use tokio::sync::{Mutex, mpsc};
use uuid::Uuid;

use crate::audio_pipeline::{PlayCommandParams, PlaybackHandle, spawn_audio_stream};
use crate::call_link::{ActiveCall, broadcast_music_state, join_voice_call, leave_voice_call};
use crate::config::BotConfig;
use crate::protocol::{MusicStateSnapshot, MusicTrack, PlaybackStatus};
use crate::queue::MusicQueue;
use crate::resolver::YtDlpResolver;

#[derive(Debug, Clone)]
pub(crate) enum PlayerEvent {
    TrackStarted {
        generation: u64,
    },
    TrackEnded {
        generation: u64,
        outcome: crate::audio_pipeline::StreamOutcome,
    },
    AutoDjResolved {
        generation: u64,
        room_id: OwnedRoomId,
        track: Option<Box<MusicTrack>>,
    },
}

pub(crate) struct MusicPlayer {
    pub(crate) core: Arc<Core>,
    pub(crate) config: BotConfig,
    pub(crate) resolver: YtDlpResolver,
    pub(crate) event_tx: mpsc::UnboundedSender<PlayerEvent>,
    pub(crate) bot_user_id: String,
    pub(crate) call: Option<ActiveCall>,
    pub(crate) playback: Option<PlaybackHandle>,
    pub(crate) voice_room_id: Option<OwnedRoomId>,
    pub(crate) music_session_id: String,
    pub(crate) host_user_id: Option<String>,
    pub(crate) locked: bool,
    pub(crate) auto_dj: bool,
    pub(crate) status: PlaybackStatus,
    pub(crate) queue: MusicQueue,
    pub(crate) recent_video_ids: Vec<String>,
    pub(crate) last_participant_count: usize,
    pub(crate) base_position_ms: u64,
    pub(crate) play_started_at: Option<Instant>,
    pub(crate) idle_since: Option<Instant>,
    pub(crate) empty_since: Option<Instant>,
    pub(crate) generation: u64,
}

pub(crate) type SharedPlayer = Arc<Mutex<MusicPlayer>>;

fn now_epoch_ms() -> u64 {
    let duration = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
}

impl MusicPlayer {
    pub(crate) fn new(
        core: Arc<Core>,
        config: BotConfig,
        bot_user_id: String,
        event_tx: mpsc::UnboundedSender<PlayerEvent>,
    ) -> Self {
        let resolver = YtDlpResolver {
            ytdlp_bin: config.ytdlp_bin.clone(),
            cookies_file: config.ytdlp_cookies_file.clone(),
            pot_provider_url: config.ytdlp_pot_provider_url.clone(),
            extra_args: config.ytdlp_extra_args.clone(),
            max_playlist_items: config.max_playlist_items,
        };
        Self {
            core,
            config,
            resolver,
            event_tx,
            bot_user_id,
            call: None,
            playback: None,
            voice_room_id: None,
            music_session_id: Uuid::new_v4().to_string(),
            host_user_id: None,
            locked: false,
            auto_dj: false,
            status: PlaybackStatus::Idle,
            queue: MusicQueue::default(),
            recent_video_ids: Vec::new(),
            last_participant_count: 0,
            base_position_ms: 0,
            play_started_at: None,
            idle_since: None,
            empty_since: None,
            generation: 0,
        }
    }

    pub(crate) const fn resolver(&self) -> &YtDlpResolver { &self.resolver }
    pub(crate) const fn is_locked(&self) -> bool { self.locked }
    pub(crate) fn host_user_id(&self) -> Option<&str> { self.host_user_id.as_deref() }

    pub(crate) fn is_busy_elsewhere(&self, target_room: &OwnedRoomId) -> bool {
        self.voice_room_id
            .as_ref()
            .is_some_and(|room| room != target_room && self.status != PlaybackStatus::Idle)
    }

    pub(crate) fn current_position_ms(&self) -> u64 {
        if let Some(handle) = &self.playback {
            return handle.position_ms();
        }
        match (self.status, self.play_started_at) {
            (PlaybackStatus::Playing, Some(started)) => {
                let elapsed = u64::try_from(started.elapsed().as_millis()).unwrap_or(0);
                self.base_position_ms.saturating_add(elapsed)
            }
            _ => self.base_position_ms,
        }
    }

    pub(crate) fn snapshot(&self) -> Option<MusicStateSnapshot> {
        let room_id = self.voice_room_id.as_ref()?;
        Some(MusicStateSnapshot {
            v: 1,
            bot_user_id: self.bot_user_id.clone(),
            session_id: self.music_session_id.clone(),
            voice_room_id: room_id.to_string(),
            host_user_id: self.host_user_id.clone(),
            locked: self.locked,
            status: self.status,
            loop_mode: self.queue.loop_mode,
            shuffled: self.queue.shuffled,
            auto_dj: self.auto_dj,
            position_ms: self.current_position_ms(),
            sent_at_ms: now_epoch_ms(),
            current: self.queue.current.clone(),
            queue: self.queue.upcoming.clone(),
        })
    }

    pub(crate) async fn broadcast_state(&self) {
        if let (Some(room_id), Some(snapshot)) = (self.voice_room_id.clone(), self.snapshot()) {
            broadcast_music_state(&self.core, room_id, snapshot).await;
        }
    }

    pub(crate) fn apply_encryption_key(
        &self,
        session: CallSessionId,
        identity: &str,
        key_index: u8,
        key: &str,
        own: bool,
    ) {
        if let Some(call) = &self.call
            && call.session_id == session
        {
            call.bridge.apply_encryption_key(identity, key_index, key, own);
        }
    }

    pub(crate) async fn ensure_joined(&mut self, room_id: OwnedRoomId, requester: &str) -> Result<(), String> {
        if self.voice_room_id.as_ref() == Some(&room_id) && self.call.is_some() {
            return Ok(());
        }
        if self.voice_room_id.is_some() {
            self.disconnect_call().await;
        }
        let active = join_voice_call(
            &self.core,
            room_id.clone(),
            self.config.livekit_service_url.clone(),
            &self.config.rtc_worker_bin,
            self.event_tx.clone(),
        )
        .await?;
        self.call = Some(active);
        self.voice_room_id = Some(room_id);
        self.music_session_id = Uuid::new_v4().to_string();
        self.host_user_id = Some(requester.to_owned());
        self.locked = false;
        self.auto_dj = false;
        self.recent_video_ids.clear();
        self.last_participant_count = 0;
        self.empty_since = None;
        self.idle_since = Some(Instant::now());
        Ok(())
    }

    pub(crate) async fn enqueue_tracks(
        &mut self,
        room_id: OwnedRoomId,
        requester: &str,
        tracks: Vec<MusicTrack>,
    ) -> Result<usize, String> {
        if tracks.is_empty() {
            return Ok(0);
        }
        self.ensure_joined(room_id, requester).await?;
        let (added, should_start) = self.queue.enqueue(tracks, self.config.max_playlist_items);
        if should_start {
            self.start_current_track(0).await?;
        }
        self.broadcast_state().await;
        Ok(added)
    }

    pub(crate) async fn start_current_track(&mut self, start_ms: u64) -> Result<(), String> {
        self.stop_audio_only();
        let Some(track) = self.queue.current.clone() else {
            self.status = PlaybackStatus::Idle;
            self.base_position_ms = 0;
            self.play_started_at = None;
            self.idle_since = Some(Instant::now());
            return Ok(());
        };
        self.status = PlaybackStatus::Loading;
        self.record_recent_video_id(&track.video_id);
        self.base_position_ms = start_ms;
        self.play_started_at = None;
        self.idle_since = None;
        self.broadcast_state().await;

        let ytdlp_args = self.resolver.stream_args(&track.video_id);
        let cookies_file = self.resolver.cookies_file_path();
        let Some(call) = &self.call else {
            return Err("voice call disconnected".to_owned());
        };
        self.generation = self.generation.wrapping_add(1);
        let generation = self.generation;
        self.playback = Some(spawn_audio_stream(
            &call.bridge,
            PlayCommandParams {
                generation,
                ffmpeg_bin: self.config.ffmpeg_bin.clone(),
                ytdlp_bin: Some(self.config.ytdlp_bin.clone()),
                ytdlp_args,
                cookies_file,
                stream_url: None,
                start_ms,
                loudnorm_enabled: self.config.loudnorm_enabled,
            },
        ));
        Ok(())
    }

    fn stop_audio_only(&mut self) {
        self.generation = self.generation.wrapping_add(1);
        if let Some(handle) = self.playback.take() {
            handle.cancel();
        }
    }

    pub(crate) async fn disconnect_call(&mut self) {
        self.stop_audio_only();
        self.queue.clear();
        self.base_position_ms = 0;
        self.play_started_at = None;
        self.status = PlaybackStatus::Disconnected;
        self.broadcast_state().await;
        if let Some(call) = self.call.take() {
            leave_voice_call(&self.core, call).await;
        }
        self.voice_room_id = None;
        self.host_user_id = None;
        self.locked = false;
        self.auto_dj = false;
        self.recent_video_ids.clear();
        self.last_participant_count = 0;
        self.idle_since = None;
        self.empty_since = None;
    }

    fn record_recent_video_id(&mut self, video_id: &str) {
        self.recent_video_ids.retain(|id| id != video_id);
        self.recent_video_ids.push(video_id.to_owned());
        if self.recent_video_ids.len() > 25 {
            let drain_count = self.recent_video_ids.len() - 25;
            self.recent_video_ids.drain(..drain_count);
        }
    }

    pub(crate) fn spawn_auto_dj(&self, seed: MusicTrack) {
        let Some(room_id) = self.voice_room_id.clone() else {
            return;
        };
        let resolver = self.resolver.clone();
        let recent = self.recent_video_ids.clone();
        let bot_user_id = self.bot_user_id.clone();
        let event_tx = self.event_tx.clone();
        let generation = self.generation;
        tokio::spawn(async move {
            let track = match resolver
                .resolve_related_track(&seed, &recent, &bot_user_id)
                .await
            {
                Ok(track) => track,
                Err(error) => {
                    tracing::warn!(%error, "Auto-DJ lookup failed");
                    None
                }
            };
            let _ = event_tx.send(PlayerEvent::AutoDjResolved {
                generation,
                room_id,
                track: track.map(Box::new),
            });
        });
    }

    pub(crate) async fn tick_watchdog(&mut self) {
        let Some(call) = &self.call else { return; };
        let participant_count = call.bridge.remote_participant_count();
        if participant_count == 0 {
            self.last_participant_count = 0;
            let since = *self.empty_since.get_or_insert_with(Instant::now);
            if since.elapsed() >= Duration::from_secs(self.config.empty_room_leave_secs) {
                tracing::info!("voice channel empty; leaving call");
                self.disconnect_call().await;
                return;
            }
        } else {
            self.empty_since = None;
            let joined = participant_count > self.last_participant_count;
            self.last_participant_count = participant_count;
            if joined {
                self.broadcast_state().await;
            }
        }
        if matches!(self.status, PlaybackStatus::Idle | PlaybackStatus::Paused)
            && let Some(since) = self.idle_since
            && since.elapsed() >= Duration::from_secs(self.config.idle_leave_secs)
        {
            tracing::info!("music bot idle timeout reached; leaving call");
            self.disconnect_call().await;
        }
    }

    pub(crate) fn queue_summary(&self) -> String {
        self.queue.summary(match self.status {
            PlaybackStatus::Idle => "idle",
            PlaybackStatus::Loading => "loading",
            PlaybackStatus::Playing => "playing",
            PlaybackStatus::Paused => "paused",
            PlaybackStatus::Disconnected => "disconnected",
        })
    }
}
