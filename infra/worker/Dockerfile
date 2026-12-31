FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    NODE_ENV=production

# System dependencies for Manim, Remotion (Headless Chromium), FFmpeg, Pillow, Hindi Devanagari rendering, and Node.js 22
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
    unzip \
    fonts-noto-core \
    fonts-noto-extra \
    fonts-dejavu-core \
    fonts-liberation \
    libnss3 \
    libnspr4 \
    libatk1.0-0t64 \
    libatk-bridge2.0-0t64 \
    libcups2t64 \
    libdrm2 \
    libxkbcommon0 \
    libxcomposite1 \
    libxdamage1 \
    libxfixes3 \
    libxrandr2 \
    libgbm1 \
    libasound2t64 \
    libatspi2.0-0t64 \
    libxshmfence1 \
    libglu1-mesa \
    && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && rm -rf /var/lib/apt/lists/*

# Python virtual environment with Manim and common video/audio libraries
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
       yt-dlp \
       youtube-transcript-api \
       auto-editor

# Install Social Studio production CLI utilities (pause-cut, safe-area grid QC, cut-to-cut SRT, dynamic audio, multi-track GPU editor)
COPY pc-connector/tools/studio_pause_cut.py /usr/local/bin/studio-pause-cut
COPY pc-connector/tools/studio_qc_grid.py /usr/local/bin/studio-qc-grid
COPY pc-connector/tools/studio_srt_gen.py /usr/local/bin/studio-srt-gen
COPY pc-connector/tools/studio_audio_fetch.py /usr/local/bin/studio-audio-fetch
COPY pc-connector/tools/studio_multitrack_edit.py /usr/local/bin/studio-multitrack-edit
COPY pc-connector/tools/studio_yt_inspect.py /usr/local/bin/studio-yt-inspect
RUN printf '#!/usr/bin/env bash\nexec env PYTHONPATH=/workspace/studio-edit-engine python3 -m studio_edit_engine.cli "$@"\n' > /usr/local/bin/studio-edit \
    && printf '#!/usr/bin/env bash\nexec python3 /workspace/studio-gpu-bridge/colab_gpu_client.py "$@"\n' > /usr/local/bin/studio-gpu \
    && printf '#!/usr/bin/env bash\nexec /workspace/_shared_tools/studio-drive-archive "$@"\n' > /usr/local/bin/studio-drive-archive \
    && chmod 0755 /usr/local/bin/studio-pause-cut /usr/local/bin/studio-qc-grid /usr/local/bin/studio-srt-gen /usr/local/bin/studio-audio-fetch /usr/local/bin/studio-multitrack-edit /usr/local/bin/studio-yt-inspect /usr/local/bin/studio-edit /usr/local/bin/studio-gpu /usr/local/bin/studio-drive-archive

# Non-root user for strict OS-level sandbox isolation
RUN useradd -m -s /bin/bash -u 1001 studio \
    && mkdir -p /app/pc-connector /opt/remotion-studio /workspace /home/studio/.gemini/antigravity-cli \
    && chown -R studio:studio /app /opt/remotion-studio /workspace /home/studio

# Shared pre-installed Remotion Motion-Graphics Studio (React + SVG + spring() + Headless Chromium)
WORKDIR /opt/remotion-studio
COPY --chown=studio:studio infra/worker/remotion-studio/package.json ./
RUN npm install --include=dev --no-audit --no-fund \
    && chown -R studio:studio /opt/remotion-studio
COPY --chown=studio:studio infra/worker/remotion-studio/render-studio.mjs infra/worker/remotion-studio/REMOTION_GUIDE.md ./

WORKDIR /app/pc-connector
COPY --chown=studio:studio pc-connector/package*.json ./
RUN npm ci --omit=dev

USER studio
ENV PATH="/home/studio/.local/bin:/opt/remotion-studio/node_modules/.bin:/opt/venv/bin:$PATH" \
    NODE_PATH="/opt/remotion-studio/node_modules" \
    SOCIAL_STUDIO_REMOTION_ROOT="/opt/remotion-studio" \
    ALLOWED_WORKSPACE_ROOT=/workspace \
    MAX_CONCURRENT_TURNS=2 \
    ENABLE_TTS_PROXY=true \
    TTS_PROXY_PORT=4545

# Pre-download Remotion Chrome Headless Shell as studio user (zero download wait during video renders)
RUN cd /opt/remotion-studio && npx remotion browser ensure

# Install official Linux Antigravity CLI (`agy`) BEFORE copying src so code edits rebuild in <1s
RUN curl -fsSL https://antigravity.google/cli/install.sh | bash \
    && agy --version

# Pre-install official Chrome DevTools MCP for gated Google Flow automation (zero runtime download wait)
RUN npm install --prefix /home/studio/.flow-mcp --no-audit --no-fund chrome-devtools-mcp@latest
# Pre-install open-source HyperFrames + GSAP + Three.js for agency-grade motion graphics (Apache 2.0, local render)
RUN mkdir -p /home/studio/hyperframes-studio && cd /home/studio/hyperframes-studio && npm init -y >/dev/null && npm install --no-audit --no-fund hyperframes@0.10.40 gsap three
ENV PATH="/usr/lib/wsl/lib:/home/studio/hyperframes-studio/node_modules/.bin:${PATH}" \
    LD_LIBRARY_PATH="/usr/lib/wsl/lib" \
    NVIDIA_VISIBLE_DEVICES=0 \
    NVIDIA_DRIVER_CAPABILITIES=compute,video,utility \
    SOCIAL_STUDIO_GPU_ENCODER=h264_nvenc \
    SOCIAL_STUDIO_GPU_INDEX=0 \
    HYPERFRAMES_STUDIO_ROOT="/home/studio/hyperframes-studio" \
    HYPERFRAMES_BROWSER_PATH="/opt/remotion-studio/node_modules/.remotion/chrome-headless-shell/158.0.8127.2-remotion-v3/linux64/chrome-headless-shell-linux64/chrome-headless-shell" \
    CHROME_DEVTOOLS_MCP_BIN=/home/studio/.flow-mcp/node_modules/.bin/chrome-devtools-mcp \
    FLOW_BROWSER_CDP_URL=http://flow-browser:9222 \
    FLOW_STAGING_DIR=/flow-staging

COPY --chown=studio:studio pc-connector/src ./src
COPY --chown=studio:studio pc-connector/train-all-prompt-engineers.mjs pc-connector/test-router.mjs ./
ENV MAX_CONCURRENT_TURNS=4

CMD ["node", "src/index.js"]
