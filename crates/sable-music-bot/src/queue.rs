use rand::seq::SliceRandom;

use crate::protocol::{LoopMode, MusicTrack};

#[derive(Debug, Default)]
pub(crate) struct MusicQueue {
    pub(crate) current: Option<MusicTrack>,
    pub(crate) upcoming: Vec<MusicTrack>,
    pub(crate) loop_mode: LoopMode,
    pub(crate) shuffled: bool,
}

impl MusicQueue {
    pub(crate) fn enqueue(&mut self, tracks: Vec<MusicTrack>, max_items: usize) -> (usize, bool) {
        let should_start = self.current.is_none();
        let mut iter = tracks.into_iter().take(max_items);
        let mut added = 0usize;
        if should_start && let Some(first) = iter.next() {
            self.current = Some(first);
            added += 1;
        }
        for track in iter {
            self.upcoming.push(track);
            added += 1;
        }
        (added, should_start && added > 0)
    }

    pub(crate) fn skip(&mut self) -> Option<MusicTrack> {
        let skipped = self.current.take();
        if let Some(track) = skipped.clone()
            && self.loop_mode == LoopMode::Queue
        {
            self.upcoming.push(track);
        }
        self.current = if self.upcoming.is_empty() {
            None
        } else {
            Some(self.upcoming.remove(0))
        };
        skipped
    }

    pub(crate) fn advance_after_finish(&mut self) -> bool {
        if self.loop_mode == LoopMode::Track && self.current.is_some() {
            return true;
        }
        let _ = self.skip();
        self.current.is_some()
    }

    pub(crate) fn set_loop(&mut self, mode: Option<LoopMode>) -> LoopMode {
        self.loop_mode = mode.unwrap_or(match self.loop_mode {
            LoopMode::Off => LoopMode::Track,
            LoopMode::Track => LoopMode::Queue,
            LoopMode::Queue => LoopMode::Off,
        });
        self.loop_mode
    }

    pub(crate) fn shuffle(&mut self) {
        if self.upcoming.len() > 1 {
            let mut rng = rand::rng();
            self.upcoming.shuffle(&mut rng);
            self.shuffled = true;
        } else {
            self.shuffled = !self.shuffled;
        }
    }

    pub(crate) fn remove_item(&mut self, item_id: &str) -> bool {
        let before = self.upcoming.len();
        self.upcoming.retain(|item| item.id != item_id);
        self.upcoming.len() != before
    }

    pub(crate) fn move_item(&mut self, item_id: &str, target_index: usize) -> bool {
        let Some(from) = self.upcoming.iter().position(|item| item.id == item_id) else {
            return false;
        };
        if self.upcoming.is_empty() {
            return false;
        }
        let to = target_index.min(self.upcoming.len() - 1);
        let item = self.upcoming.remove(from);
        self.upcoming.insert(to, item);
        true
    }

    pub(crate) fn play_item(&mut self, item_id: &str) -> bool {
        let Some(idx) = self.upcoming.iter().position(|item| item.id == item_id) else {
            return false;
        };
        let next = self.upcoming.remove(idx);
        if let Some(prev) = self.current.take() {
            self.upcoming.push(prev);
        }
        self.current = Some(next);
        true
    }

    pub(crate) fn clear_upcoming(&mut self) -> bool {
        if self.upcoming.is_empty() {
            return false;
        }
        self.upcoming.clear();
        self.shuffled = false;
        true
    }

    pub(crate) fn clear(&mut self) {
        self.current = None;
        self.upcoming.clear();
        self.loop_mode = LoopMode::Off;
        self.shuffled = false;
    }

    pub(crate) fn summary(&self, status_label: &str) -> String {
        let mut lines = Vec::new();
        if let Some(cur) = &self.current {
            lines.push(format!("Now playing: {} ({status_label})", cur.title));
        } else {
            lines.push("Nothing is currently playing.".to_owned());
        }
        for (idx, item) in self.upcoming.iter().take(10).enumerate() {
            lines.push(format!("{}. {}", idx + 1, item.title));
        }
        if self.upcoming.len() > 10 {
            lines.push(format!("…and {} more", self.upcoming.len() - 10));
        }
        lines.join("\n")
    }
}

#[cfg(test)]
mod tests {
    use super::MusicQueue;
    use crate::protocol::{LoopMode, MusicTrack};

    fn track(id: &str) -> MusicTrack {
        MusicTrack {
            id: id.to_owned(),
            video_id: format!("vid-{id}"),
            title: format!("Track {id}"),
            author: Some("Artist".to_owned()),
            duration_ms: Some(120_000),
            thumbnail_url: "https://i.ytimg.com/vi/abc/mqdefault.jpg".to_owned(),
            webpage_url: "https://www.youtube.com/watch?v=abc".to_owned(),
            is_live: false,
            added_by: "@alice:example.org".to_owned(),
        }
    }

    #[test]
    fn enqueue_caps_playlist_and_starts_first_track() {
        let mut q = MusicQueue::default();
        let batch = (0..120).map(|i| track(&i.to_string())).collect();
        let (added, start) = q.enqueue(batch, 100);
        assert_eq!(added, 100);
        assert!(start);
        assert_eq!(q.current.as_ref().unwrap().id, "0");
        assert_eq!(q.upcoming.len(), 99);
    }

    #[test]
    fn loop_modes_and_skip_behave_correctly() {
        let mut q = MusicQueue::default();
        q.enqueue(vec![track("1"), track("2")], 100);

        assert_eq!(q.set_loop(None), LoopMode::Track);
        assert!(q.advance_after_finish());
        assert_eq!(q.current.as_ref().unwrap().id, "1");

        assert_eq!(q.set_loop(Some(LoopMode::Queue)), LoopMode::Queue);
        let skipped = q.skip();
        assert_eq!(skipped.unwrap().id, "1");
        assert_eq!(q.current.as_ref().unwrap().id, "2");
        assert_eq!(q.upcoming.len(), 1);
        assert_eq!(q.upcoming[0].id, "1");
    }

    #[test]
    fn move_remove_and_play_item() {
        let mut q = MusicQueue::default();
        q.enqueue(vec![track("1"), track("2"), track("3"), track("4")], 100);

        assert!(q.move_item("4", 0));
        assert_eq!(q.upcoming[0].id, "4");

        assert!(q.remove_item("2"));
        assert_eq!(q.upcoming.len(), 2);

        assert!(q.play_item("3"));
        assert_eq!(q.current.as_ref().unwrap().id, "3");
        assert_eq!(q.upcoming.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(), ["4", "1"]);
    }

    #[test]
    fn shuffle_preserves_all_upcoming_items() {
        let mut q = MusicQueue::default();
        q.enqueue((0..10).map(|i| track(&i.to_string())).collect(), 100);
        q.shuffle();
        assert!(q.shuffled);
        assert_eq!(q.upcoming.len(), 9);
    }

    #[test]
    fn clear_upcoming_preserves_current_and_loop_mode() {
        let mut q = MusicQueue::default();
        q.enqueue(vec![track("1"), track("2"), track("3")], 100);
        q.set_loop(Some(LoopMode::Queue));
        q.shuffle();

        assert!(q.clear_upcoming());
        assert_eq!(q.upcoming.len(), 0);
        assert!(!q.shuffled);
        assert_eq!(q.current.as_ref().unwrap().id, "1");
        assert_eq!(q.loop_mode, LoopMode::Queue);
        assert!(!q.clear_upcoming());
    }
}
