FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive \
    DISPLAY=:99 \
    SCREEN_WIDTH=1440 \
    SCREEN_HEIGHT=900 \
    SCREEN_DEPTH=24 \
    FLOW_START_MODE=login \
    FLOW_HOME_URL=https://labs.google/fx/tools/flow

# Base desktop, Xvfb, VNC, noVNC, fonts, socat, Python, and Chrome prerequisites
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    gnupg \
    wget \
    xvfb \
    fluxbox \
    x11vnc \
    novnc \
    websockify \
    socat \
    dbus-x11 \
    python3 \
    procps \
    fonts-noto-core \
    fonts-noto-color-emoji \
    fonts-dejavu-core \
    fonts-liberation \
    libgl1 \
    libvulkan1 \
    mesa-vulkan-drivers \
    xdg-utils \
    && install -m 0755 -d /etc/apt/keyrings \
    && curl -fsSL https://dl.google.com/linux/linux_signing_key.pub | gpg --dearmor -o /etc/apt/keyrings/google-chrome.gpg \
    && chmod a+r /etc/apt/keyrings/google-chrome.gpg \
    && echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" \
       > /etc/apt/sources.list.d/google-chrome.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends google-chrome-stable \
    && rm -rf /var/lib/apt/lists/* \
    && google-chrome-stable --version

# Auto-redirect http://127.0.0.1:6080/ directly into scaled noVNC session
RUN printf '<!doctype html><html><head><meta http-equiv="refresh" content="0;url=/vnc.html?autoconnect=1&resize=scale&reconnect=1"></head><body>Connecting to Social Studio Flow Browser...</body></html>\n' \
    > /usr/share/novnc/index.html

# Non-root user uid=1001 matching social-studio-worker (`studio` uid=1001) for clean shared volume permissions
RUN useradd -m -s /bin/bash -u 1001 chrome \
    && mkdir -p /data/chrome-profile /flow-staging/in /flow-staging/downloads /tmp/.X11-unix \
    && chmod 1777 /tmp/.X11-unix \
    && chown -R chrome:chrome /data/chrome-profile /flow-staging /home/chrome

COPY infra/flow-browser/seed-prefs.py /usr/local/bin/seed-prefs.py
COPY infra/flow-browser/flow-mode.sh /usr/local/bin/flow-mode
COPY infra/flow-browser/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY infra/flow-browser/download-policy.json /etc/opt/chrome/policies/managed/social_studio_downloads.json

RUN sed -i 's/\r$//' /usr/local/bin/seed-prefs.py /usr/local/bin/flow-mode /usr/local/bin/entrypoint.sh /etc/opt/chrome/policies/managed/social_studio_downloads.json \
    && chmod 644 /etc/opt/chrome/policies/managed/social_studio_downloads.json \
    && chmod +x /usr/local/bin/seed-prefs.py /usr/local/bin/flow-mode /usr/local/bin/entrypoint.sh

USER chrome
WORKDIR /home/chrome

# 6080 = noVNC web UI (bind strictly to 127.0.0.1:6080 on host!)
# 9222 = Internal Docker-network CDP port (NEVER expose to host!)
EXPOSE 6080 9222

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
