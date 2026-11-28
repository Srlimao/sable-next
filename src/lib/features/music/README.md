# Music Bot Feature (`src/lib/features/music/`)

Native Sable UI and state synchronization for the `sable-music-bot` MatrixRTC / LiveKit music bot.

## Protocol (`moe.sable.music.*`)

- `moe.sable.music.state`: Published by the bot as custom timeline events whenever playback state, track, queue, loop mode, shuffle, or DJ Lock changes.
- `moe.sable.music.action`: Sent silently by Sable UI (`core.rpc.messages.sendRawEvent`) to control playback, enqueue URLs/videos, reorder/remove queue items, or request a YouTube search.
- `moe.sable.music.search_results`: Published by the bot in response to `action: "search"`, correlated client-side by `requestId`.

## Audio Fidelity (RNNoise Bypass)

Sable's `CallAudio.svelte` routes regular `Microphone` tracks through RNNoise incoming voice isolation when enabled. Passing `unfiltered` for the bot's user ID bypasses RNNoise so stereo music streams cleanly without voice-denoising artifacts, while per-user local volume binds directly to `participantVolume(botUserId)`.
