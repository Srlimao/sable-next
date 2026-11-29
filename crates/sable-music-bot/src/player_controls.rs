use sable_core::ruma::OwnedRoomId;

use crate::audio_pipeline::StreamOutcome;
use crate::player::MusicPlayer;
use crate::protocol::{LoopMode, MusicTrack, PlaybackStatus};

impl MusicPlayer {
    pub(crate) async fn pause(&mut self) -> bool {
        if self.status != PlaybackStatus::Playing {
            return false;
        }
        self.base_position_ms = self.current_position_ms();
        self.play_started_at = None;
        if let Some(handle) = &self.playback {
            handle.set_paused(true);
        }
        self.status = PlaybackStatus::Paused;
        self.idle_since = Some(std::time::Instant::now());
        self.broadcast_state().await;
        true
    }

    pub(crate) async fn resume(&mut self) -> bool {
        if self.status != PlaybackStatus::Paused || self.queue.current.is_none() {
            return false;
        }
        if let Some(handle) = &self.playback {
            handle.set_paused(false);
        }
        self.play_started_at = Some(std::time::Instant::now());
        self.status = PlaybackStatus::Playing;
        self.idle_since = None;
        self.broadcast_state().await;
        true
    }

    pub(crate) async fn seek(&mut self, position_ms: u64) -> Result<bool, String> {
        let Some(track) = &self.queue.current else {
            return Ok(false);
        };
        if track.is_live {
            return Ok(false);
        }
        let target = track
            .duration_ms
            .map_or(position_ms, |dur| position_ms.min(dur));
        self.start_current_track(target).await?;
        self.broadcast_state().await;
        Ok(true)
    }

    pub(crate) async fn skip(&mut self) -> Result<Option<MusicTrack>, String> {
        let skipped = self.queue.skip();
        self.start_current_track(0).await?;
        if self.queue.current.is_none()
            && self.auto_dj
            && let Some(seed) = skipped.clone()
        {
            self.spawn_auto_dj(seed);
        }
        self.broadcast_state().await;
        Ok(skipped)
    }

    pub(crate) async fn handle_track_started(&mut self, generation: u64) {
        if generation != self.generation || self.status != PlaybackStatus::Loading {
            return;
        }
        self.status = PlaybackStatus::Playing;
        self.play_started_at = Some(std::time::Instant::now());
        if let Some(handle) = &self.playback {
            handle.mark_started();
        }
        self.broadcast_state().await;
    }

    pub(crate) async fn handle_track_ended(&mut self, generation: u64, outcome: StreamOutcome) {
        if generation != self.generation || outcome == StreamOutcome::Cancelled {
            return;
        }
        let seed = self.queue.current.clone();
        let has_next = if outcome == StreamOutcome::Finished {
            self.queue.advance_after_finish()
        } else {
            let _ = self.queue.skip();
            self.queue.current.is_some()
        };
        if has_next && let Err(error) = self.start_current_track(0).await {
            tracing::warn!(%error, "advancing track failed");
            self.queue.current = None;
            self.status = PlaybackStatus::Idle;
        } else if !has_next {
            let _ = self.start_current_track(0).await;
            if self.auto_dj
                && let Some(seed) = seed
            {
                self.spawn_auto_dj(seed);
            }
        }
        self.broadcast_state().await;
    }

    pub(crate) async fn handle_auto_dj_resolved(
        &mut self,
        generation: u64,
        room_id: OwnedRoomId,
        track: Option<Box<MusicTrack>>,
    ) {
        if !self.auto_dj
            || generation != self.generation
            || self.voice_room_id.as_ref() != Some(&room_id)
            || self.queue.current.is_some()
        {
            return;
        }
        let Some(track) = track else {
            return;
        };
        let (added, should_start) = self.queue.enqueue(vec![*track], self.config.max_playlist_items);
        if added > 0 && should_start {
            if let Err(error) = self.start_current_track(0).await {
                tracing::warn!(%error, "Auto-DJ playback failed");
                self.queue.current = None;
                self.status = PlaybackStatus::Idle;
            }
            self.broadcast_state().await;
        }
    }

    pub(crate) async fn set_loop(&mut self, mode: Option<LoopMode>) -> LoopMode {
        let next = self.queue.set_loop(mode);
        self.broadcast_state().await;
        next
    }

    pub(crate) async fn shuffle(&mut self) {
        self.queue.shuffle();
        self.broadcast_state().await;
    }

    pub(crate) async fn remove_item(&mut self, item_id: &str) -> bool {
        let changed = self.queue.remove_item(item_id);
        if changed {
            self.broadcast_state().await;
        }
        changed
    }

    pub(crate) async fn move_item(&mut self, item_id: &str, target_index: usize) -> bool {
        let changed = self.queue.move_item(item_id, target_index);
        if changed {
            self.broadcast_state().await;
        }
        changed
    }

    pub(crate) async fn play_item(&mut self, item_id: &str) -> Result<bool, String> {
        if !self.queue.play_item(item_id) {
            return Ok(false);
        }
        self.start_current_track(0).await?;
        self.broadcast_state().await;
        Ok(true)
    }

    pub(crate) async fn set_locked(&mut self, locked: Option<bool>) -> bool {
        self.locked = locked.unwrap_or(!self.locked);
        self.broadcast_state().await;
        self.locked
    }

    pub(crate) async fn clear_queue(&mut self) -> bool {
        let changed = self.queue.clear_upcoming();
        if changed {
            self.broadcast_state().await;
        }
        changed
    }

    pub(crate) async fn set_auto_dj(&mut self, enabled: Option<bool>) -> bool {
        self.auto_dj = enabled.unwrap_or(!self.auto_dj);
        self.broadcast_state().await;
        self.auto_dj
    }
}
