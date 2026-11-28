mod audio_pipeline;
mod bot;
mod call_link;
mod commands;
mod config;
mod handler;
mod livekit_bridge;
mod msc4391;
mod player;
mod player_controls;
mod protocol;
mod queue;
mod resolver;
mod room_router;
mod room_sync;
mod ytdlp_parse;

use clap::Parser;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("info,sable_music_bot=debug")),
        )
        .init();

    let config = config::BotConfig::parse();
    if let Err(error) = bot::run_bot(config).await {
        tracing::error!(%error, "sable-music-bot exited with error");
        return Err(error.into());
    }
    Ok(())
}
