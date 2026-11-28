# Multi-stage build for Sable Music Bot (Rust + MatrixRTC/LiveKit + yt-dlp + ffmpeg)
FROM rust:1.97-slim-bookworm AS builder

WORKDIR /workspace
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential pkg-config libssl-dev libglib2.0-dev ca-certificates curl gnupg git \
    && curl -fsSL https://apt.llvm.org/llvm-snapshot.gpg.key | gpg --dearmor -o /usr/share/keyrings/llvm.gpg \
    && echo "deb [signed-by=/usr/share/keyrings/llvm.gpg] https://apt.llvm.org/bookworm/ llvm-toolchain-bookworm-21 main" > /etc/apt/sources.list.d/llvm.list \
    && apt-get update && apt-get install -y --no-install-recommends clang-21 \
    && rm -rf /var/lib/apt/lists/*

ENV CC=clang-21
ENV CXX=clang++-21

COPY . .
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/usr/local/cargo/git \
    --mount=type=cache,target=/workspace/target \
    cargo build --release -p sable-music-bot -p sable-music-rtc \
    && mkdir -p /out \
    && cp /workspace/target/release/sable-music-bot /out/sable-music-bot \
    && cp /workspace/target/release/sable-music-rtc /out/sable-music-rtc

FROM debian:bookworm-slim AS runtime

COPY --from=denoland/deno:bin /deno /usr/local/bin/deno

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    ffmpeg \
    python3 \
    python3-pip \
    && pip3 install --no-cache-dir --break-system-packages \
       "yt-dlp[default]" \
       bgutil-ytdlp-pot-provider \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /out/sable-music-bot /usr/local/bin/sable-music-bot
COPY --from=builder /out/sable-music-rtc /usr/local/bin/sable-music-rtc

VOLUME ["/data", "/config"]
ENV DATA_DIR=/data
ENV YTDLP_BIN=yt-dlp
ENV FFMPEG_BIN=ffmpeg
ENV RTC_WORKER_BIN=/usr/local/bin/sable-music-rtc

ENTRYPOINT ["/usr/local/bin/sable-music-bot"]
