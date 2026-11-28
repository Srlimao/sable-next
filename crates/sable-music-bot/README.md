# Sable Music Bot (`sable-music-bot`)

Always-on MatrixRTC + LiveKit music bot for Sable. Joins Matrix voice rooms, streams 48 kHz stereo Opus audio from YouTube & YouTube Music via `yt-dlp` and `ffmpeg`, supports E2EE MatrixRTC calls, and syncs live state/queue controls with Sable's native mini-player and drawer.

## Quick Start (Docker Compose)

1. **Create a dedicated Matrix account** for the bot on your homeserver (e.g. `@music:example.org`) with password login enabled for initial sign-in.
2. **Create a `.env` file** next to `docker-compose.yml`:
   ```env
   MATRIX_HOMESERVER=https://matrix.example.org
   MATRIX_USER=@music:example.org
   MATRIX_PASSWORD=your-bot-password
   ALLOWED_HOMESERVERS=example.org
   ```
3. **(Optional — Recommended) Export YouTube Premium `cookies.txt`:**
   - Open an incognito/private browser window, sign in to your YouTube Premium account, visit `https://music.youtube.com`, export cookies in Netscape `cookies.txt` format (e.g., via "Get cookies.txt LOCALLY"), and close the incognito window immediately so YouTube doesn't rotate the session token.
   - Save the file as `crates/sable-music-bot/cookies.txt` and uncomment the `./cookies.txt:/config/cookies.txt:ro` volume line in `docker-compose.yml`.
4. **Start the bot + PO token provider:**
   ```bash
   cd crates/sable-music-bot
   docker compose up -d --build
   ```
5. **Invite the bot** to any voice room (and any text rooms if you want chat commands there too). In Sable, type `/play <youtube url or search>` or click the music icon in a voice call!

## Commands

Both structured **MSC4391 slash commands** (`/play`, `/skip`, etc.) and plain-text `!` commands work in voice rooms and cross-room from text rooms (auto-targeting the voice room you are currently in):

- `/play <url or query>` (`!p`) — Play or enqueue a YouTube / YouTube Music track, playlist (up to 100 tracks), or search query
- `/skip` (`!s`) — Skip the current track
- `/pause` / `/resume` — Pause or resume playback
- `/seek <1:30 | 90s>` — Seek within the current track
- `/loop <off | track | queue>` — Cycle or set repeat mode
- `/shuffle` — Shuffle the upcoming queue
- `/lock [true|false]` — Toggle DJ Lock (restricts controls to session host and moderators with PL ≥ 50)
- `/queue` (`!q`) — Print current track and upcoming queue
- `/stop` / `/leave` — Stop playback, clear queue, and disconnect from voice

## Development & Testing

`sable-music-bot` builds and runs unit tests cleanly everywhere with zero WebRTC/OpenSSL linker conflicts, while WebRTC/LiveKit media publishing runs in the companion [`sable-music-rtc`](../sable-music-rtc/Cargo.toml) subprocess built automatically in Docker:

```sh
cargo test -p sable-music-bot
cargo clippy -p sable-music-bot --all-targets --no-deps
```
