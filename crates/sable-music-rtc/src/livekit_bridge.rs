use std::sync::Arc;

use base64::Engine as _;
use base64::engine::general_purpose::{STANDARD, STANDARD_NO_PAD};
use livekit::e2ee::key_provider::{KeyProvider, KeyProviderOptions};
use livekit::e2ee::{E2eeOptions, EncryptionType};
use livekit::options::{AudioEncoding, TrackPublishOptions};
use livekit::prelude::*;
use livekit::webrtc::audio_source::AudioSourceOptions;
use livekit::webrtc::audio_source::native::NativeAudioSource;
use livekit::webrtc::prelude::RtcAudioSource;
use thiserror::Error;
use tokio::sync::mpsc;

use crate::ipc::WorkerEvent;

#[derive(Debug, Error)]
pub(crate) enum BridgeError {
    #[error("failed to connect to LiveKit room: {0}")]
    Connect(#[from] RoomError),
}

pub(crate) struct LivekitBridge {
    room: Arc<Room>,
    key_provider: Option<KeyProvider>,
    audio_source: NativeAudioSource,
    remote_count: usize,
    event_task: tokio::task::JoinHandle<()>,
}

impl LivekitBridge {
    pub(crate) async fn connect(
        url: &str,
        jwt: &str,
        encrypt_media: bool,
        event_tx: mpsc::UnboundedSender<WorkerEvent>,
    ) -> Result<Self, BridgeError> {
        let mut options = RoomOptions::default();
        options.auto_subscribe = false;

        let key_provider = if encrypt_media {
            let provider = KeyProvider::new(KeyProviderOptions {
                ratchet_window_size: 0,
                failure_tolerance: -1,
                ..Default::default()
            });
            options.encryption = Some(E2eeOptions {
                encryption_type: EncryptionType::Gcm,
                key_provider: provider.clone(),
            });
            Some(provider)
        } else {
            None
        };

        let (room, mut events) = Room::connect(url, jwt, options).await?;
        let room = Arc::new(room);

        let audio_source = NativeAudioSource::new(
            AudioSourceOptions {
                echo_cancellation: false,
                noise_suppression: false,
                auto_gain_control: false,
            },
            48_000,
            2,
            1000,
        );
        let track = LocalAudioTrack::create_audio_track(
            "music",
            RtcAudioSource::Native(audio_source.clone()),
        );
        let publish_options = TrackPublishOptions {
            source: TrackSource::Microphone,
            dtx: false,
            red: true,
            audio_encoding: Some(AudioEncoding {
                max_bitrate: 128_000,
            }),
            ..Default::default()
        };
        room.local_participant()
            .publish_track(LocalTrack::Audio(track), publish_options)
            .await?;

        let remote_count = room.remote_participants().len();
        let room_ref = room.clone();
        let event_task = tokio::spawn(async move {
            while let Some(event) = events.recv().await {
                match event {
                    RoomEvent::ParticipantConnected(_) | RoomEvent::ParticipantDisconnected(_) => {
                        let _ = event_tx.send(WorkerEvent::Participants {
                            remote_count: room_ref.remote_participants().len(),
                        });
                    }
                    RoomEvent::Disconnected { .. } => {
                        let _ = event_tx.send(WorkerEvent::Disconnected);
                        break;
                    }
                    _ => {}
                }
            }
        });

        Ok(Self {
            room,
            key_provider,
            audio_source,
            remote_count,
            event_task,
        })
    }

    pub(crate) fn audio_source(&self) -> NativeAudioSource {
        self.audio_source.clone()
    }

    pub(crate) const fn initial_remote_count(&self) -> usize {
        self.remote_count
    }

    pub(crate) fn apply_encryption_key(
        &self,
        identity: &str,
        key_index: u8,
        encoded_key: &str,
        own: bool,
    ) {
        let Some(provider) = &self.key_provider else {
            return;
        };
        let Ok(bytes) = STANDARD_NO_PAD
            .decode(encoded_key)
            .or_else(|_| STANDARD.decode(encoded_key))
        else {
            tracing::warn!(identity, "failed to base64-decode call encryption key");
            return;
        };
        let participant_id: ParticipantIdentity = identity.to_owned().into();
        provider.set_key(&participant_id, i32::from(key_index), bytes);

        if own {
            let local_id = self.room.local_participant().identity();
            for ((ident, _), cryptor) in self.room.e2ee_manager().frame_cryptors() {
                if ident == local_id && cryptor.key_index() != i32::from(key_index) {
                    cryptor.set_key_index(i32::from(key_index));
                }
            }
        }
    }

    pub(crate) async fn close(self) {
        self.event_task.abort();
        let _ = self.room.close().await;
    }
}
