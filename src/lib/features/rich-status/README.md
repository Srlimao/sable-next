# Rich Status (`src/lib/features/rich-status/`)

Automatic game and Steam activity detection, Matrix sync, and UI cards.

## Architecture
- **Shared types (`src/lib/platform/rich-status-types.ts`)**: Framework-free interfaces and normalizers shared by Electron main/preload and Svelte UI.
- **Known games catalog (`src/lib/platform/known-games.ts`)**: Built-in executable/title catalog (~180+ PC games) plus Steam utility ignore list (`STEAM_IGNORED_APP_IDS`) and Steam capsule artwork URL helper.
- **Native snapshot (`crates/sable-node/src/rich_status.rs`)**: Windows Registry Steam lookup (`RunningAppID`, `Apps/<id>/Name`, `SteamPath`) and `EnumWindows` foreground/process snapshot (with UWP child PID unwrapping).
- **Electron watcher (`electron/src/rich-status.ts`, `electron/src/steam-vdf.ts`)**: 5s polling loop with disk VDF/ACF Steam name resolution, Linux `/proc` fallback, sticky `startedAt`, and IPC sync.
- **Matrix wire protocol (`src/lib/rooms/rich-activity.ts`, `rich-status.svelte.ts`)**:
  - Real-time transport via standard `m.presence` `status_msg` (`"Playing <Game>"`), compatible with Synapse, MSC4532, and other Matrix clients.
  - Best-effort structured metadata via MSC4133 profile field `moe.sable.app.activity` (`type`, `name`, `details`, `source`, `steam_app_id`, `started_at`).
  - Staleness guard: profile activity only displays while presence is online and matches the active `status_msg`.
- **UI**: `RichActivityCard.svelte` (Profile cards & settings preview), `RichActivityIcon.svelte` (Member list & DM sidebar), and `RichStatusSettings.svelte` (Privacy -> Activity).
