FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    NODE_ENV=production

# System dependencies for Manim, FFmpeg, Pillow, Hindi Devanagari rendering, and Node.js 22
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    ca-certificates \
    curl \
    git \
    ffmpeg \
    python3 \
    python3-dev \
    python3-pip \
    python3-venv \
    libcairo2-dev \
    libpango1.0-dev \
    pkg-config \
    sox \
    fonts-noto-core \
    fonts-noto-extra \
    fonts-dejavu-core \
    && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && rm -rf /var/lib/apt/lists/*

# Python virtual environment with Manim, faster-whisper, and common video/audio libraries
RUN python3 -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir \
       manim \
       pillow \
       numpy \
       requests \
       edge-tts \
       mutagen \
       faster-whisper

# Non-root user for strict OS-level sandbox isolation
RUN useradd -m -s /bin/bash -u 1001 studio \
    && mkdir -p /app/pc-connector /workspace /home/studio/.gemini/antigravity-cli /home/studio/.gemini/whisper-cache \
    && chown -R studio:studio /app /workspace /home/studio

WORKDIR /app/pc-connector
COPY --chown=studio:studio pc-connector/package*.json ./
RUN npm ci --omit=dev

USER studio
ENV PATH="/home/studio/.local/bin:/opt/venv/bin:$PATH" \
    ALLOWED_WORKSPACE_ROOT=/workspace \
    MAX_CONCURRENT_TURNS=2 \
    ENABLE_TTS_PROXY=true \
    TTS_PROXY_PORT=4545 \
    WHISPER_MODEL=small \
    WHISPER_CACHE_DIR=/home/studio/.gemini/whisper-cache

# Install official Linux Antigravity CLI (`agy`) BEFORE copying src so code edits rebuild in <1s
RUN curl -fsSL https://antigravity.google/cli/install.sh | bash \
    && agy --version

COPY --chown=studio:studio pc-connector/src ./src

CMD ["node", "src/index.js"]
