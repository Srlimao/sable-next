use std::path::PathBuf;

use clap::Parser;
use url::Url;

#[derive(Debug, Clone, Parser)]
#[command(name = "sable-music-bot", about = "MatrixRTC / LiveKit music bot for Sable")]
pub(crate) struct BotConfig {
    /// Matrix homeserver URL (e.g. <https://matrix.example.org>)
    #[arg(long, env = "MATRIX_HOMESERVER")]
    pub(crate) matrix_homeserver: Url,

    /// Matrix user ID (e.g. @music:example.org)
    #[arg(long, env = "MATRIX_USER")]
    pub(crate) matrix_user: String,

    /// Matrix password (used on initial login when no stored session exists)
    #[arg(long, env = "MATRIX_PASSWORD")]
    pub(crate) matrix_password: Option<String>,

    /// Device display name shown in Matrix device list
    #[arg(long, env = "MATRIX_DEVICE_NAME", default_value = "Sable Music Bot")]
    pub(crate) matrix_device_name: String,

    /// Directory for persistent Matrix session and E2EE crypto stores
    #[arg(long, env = "DATA_DIR", default_value = "/data")]
    pub(crate) data_dir: PathBuf,

    /// Comma-separated homeservers allowed to invite the bot (defaults to bot's homeserver)
    #[arg(long, env = "ALLOWED_HOMESERVERS", value_delimiter = ',')]
    pub(crate) allowed_homeservers: Vec<String>,

    /// Comma-separated user IDs explicitly allowed to invite the bot
    #[arg(long, env = "ALLOWED_USERS", value_delimiter = ',')]
    pub(crate) allowed_users: Vec<String>,

    /// Optional `LiveKit` JWT service URL override
    #[arg(long, env = "LIVEKIT_SERVICE_URL")]
    pub(crate) livekit_service_url: Option<String>,

    /// Path to yt-dlp executable
    #[arg(long, env = "YTDLP_BIN", default_value = "yt-dlp")]
    pub(crate) ytdlp_bin: String,

    /// Path to ffmpeg executable
    #[arg(long, env = "FFMPEG_BIN", default_value = "ffmpeg")]
    pub(crate) ffmpeg_bin: String,

    /// Optional Netscape-format cookies.txt for `YouTube` Premium access
    #[arg(long, env = "YTDLP_COOKIES_FILE")]
    pub(crate) ytdlp_cookies_file: Option<PathBuf>,

    /// Optional bgutil-ytdlp-pot-provider HTTP URL (e.g. <http://pot-provider:4416>)
    #[arg(long, env = "YTDLP_POT_PROVIDER_URL")]
    pub(crate) ytdlp_pot_provider_url: Option<String>,

    /// Extra comma-separated arguments forwarded to yt-dlp
    #[arg(long, env = "YTDLP_EXTRA_ARGS", value_delimiter = ',')]
    pub(crate) ytdlp_extra_args: Vec<String>,

    /// Maximum tracks imported from a single `YouTube` playlist
    #[arg(long, env = "MAX_PLAYLIST_ITEMS", default_value_t = 100)]
    pub(crate) max_playlist_items: usize,

    /// Seconds of idle/paused time with no playback before leaving the call
    #[arg(long, env = "IDLE_LEAVE_SECS", default_value_t = 300)]
    pub(crate) idle_leave_secs: u64,

    /// Seconds with zero remote participants before leaving an empty voice call
    #[arg(long, env = "EMPTY_ROOM_LEAVE_SECS", default_value_t = 60)]
    pub(crate) empty_room_leave_secs: u64,

    /// Apply EBU R128 loudness normalization via ffmpeg
    #[arg(long, env = "LOUDNORM_ENABLED", default_value_t = true)]
    pub(crate) loudnorm_enabled: bool,

    /// Path to `sable-music-rtc` WebRTC/LiveKit worker executable
    #[arg(long, env = "RTC_WORKER_BIN", default_value = "sable-music-rtc")]
    pub(crate) rtc_worker_bin: String,

    /// Plain-text command prefix (alongside MSC4391 slash commands)
    #[arg(long, env = "COMMAND_PREFIX", default_value = "!")]
    pub(crate) command_prefix: String,
}

impl BotConfig {
    pub(crate) fn bot_homeserver_domain(&self) -> Option<&str> {
        self.matrix_user
            .split_once(':')
            .map(|(_, server)| server)
            .filter(|server| !server.is_empty())
    }

    pub(crate) fn is_inviter_allowed(&self, inviter: &str) -> bool {
        if self
            .allowed_users
            .iter()
            .any(|user| user.trim().eq_ignore_ascii_case(inviter))
        {
            return true;
        }
        let Some((_, server)) = inviter.split_once(':') else {
            return false;
        };
        if self.allowed_homeservers.is_empty() {
            return self
                .bot_homeserver_domain()
                .is_some_and(|own| own.eq_ignore_ascii_case(server));
        }
        self.allowed_homeservers
            .iter()
            .any(|allowed| allowed.trim().eq_ignore_ascii_case(server))
    }
}

#[cfg(test)]
mod tests {
    use super::BotConfig;
    use clap::Parser as _;

    fn base_config(extra: &[&str]) -> BotConfig {
        let mut args = vec![
            "sable-music-bot",
            "--matrix-homeserver",
            "https://matrix.example.org",
            "--matrix-user",
            "@music:example.org",
        ];
        args.extend_from_slice(extra);
        BotConfig::parse_from(args)
    }

    #[test]
    fn defaults_to_bots_own_homeserver_allowlist() {
        let cfg = base_config(&[]);
        assert!(cfg.is_inviter_allowed("@alice:example.org"));
        assert!(!cfg.is_inviter_allowed("@bob:other.org"));
    }

    #[test]
    fn explicit_homeservers_and_users_allowlist() {
        let cfg = base_config(&[
            "--allowed-homeservers",
            "example.org,friends.net",
            "--allowed-users",
            "@guest:stranger.org",
        ]);
        assert!(cfg.is_inviter_allowed("@alice:friends.net"));
        assert!(cfg.is_inviter_allowed("@guest:stranger.org"));
        assert!(!cfg.is_inviter_allowed("@other:stranger.org"));
    }
}
