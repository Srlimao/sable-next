# Soundboard (`soundboard`)

Discord-style server soundboard ("Soundbits") for Sable voice calls.

## Architecture

- **Storage:** Matrix Space/Room state events of type `moe.sable.soundboard.sound`, one event per sound (`state_key = soundId`). Deleting a sound writes `{}`. Audio blobs are stored on the homeserver via Matrix media (`mxc://`).
- **Reads:** Loaded via `core.rpc.room_state.fullState({ room_id })` filtered to `moe.sable.soundboard.sound`, cached in `SoundboardSession`, and refreshed on writes, `CoreEvent::WidgetRoomEvent`, and LiveKit `catalog_updated` packets.
- **Wire Protocol (`sable.soundboard.v1`):** Reliable JSON messages on `CallSession.publishData`:
  - `play`: `{ v: 1, type: 'play', playId, soundId, spaceId, name, emoji, url, volume, trimStartMs, trimEndMs }`
  - `catalog_updated`: `{ v: 1, type: 'catalog_updated', spaceId }`
- **Audio Limits:**
  - Max sound name: 32 characters
  - Max playback duration: 10 seconds
  - Max direct upload: 2 MB (oversized or trimmed clips are downmixed to 24 kHz mono 16-bit PCM WAV)
  - Max decoded input file: 10 MB
  - Max remote fetch: 5 MB
  - Only valid `mxc://` URLs are accepted.

## Files

- `types.ts`: Constants, types, Matrix state parser/serializer, and LiveKit packet codec.
- `audio-clip.ts`: Browser audio decode, waveform peak extraction, mono WAV encoder, and upload preparation.
- `soundboard-player.ts`: Dedicated Web Audio playback engine with LRU `AudioBuffer` cache, `setSinkId` output routing, overlapping clips, and `stopAll()`.
- `soundboard-session.svelte.ts`: Reactive Svelte 5 session coordinating state loads, CRUD, LiveKit playback, rate limiting, deafen/output sync, and call indicators.
- `SoundboardTile.svelte`: Clickable soundbite tile with local preview button and active playing pulse.
- `SoundboardUploadDialog.svelte`: Add/Edit dialog with waveform trim preview, emoji picker, and volume slider.
- `SoundboardDrawer.svelte`: In-call searchable drawer grouped by current server and other servers, with footer volume slider.
