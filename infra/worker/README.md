# Social Studio Isolated Worker (Local Docker or Cloud Linux VPS)

This worker runs `pc-connector`, `agy`, Python, Manim, FFmpeg, and Hindi Devanagari fonts inside a **non-root, resource-capped Docker container** that can **only** see `/workspace` (never your host OS or personal files).

## 1. Test Locally (Windows + Docker Desktop)
1. Install Docker Desktop (WSL2 backend).
2. Copy `.env.example` to `.env` inside `infra/worker/` and set your `CONNECTOR_TOKEN`, `ELEVENLABS_API_KEY`, and `HOST_WORKSPACES_DIR=D:/Social Studio`.
3. Install Linux `agy` binary into the container or mount it, sign in once (`docker compose run --rm studio-worker agy`), then start:
   ```bash
   docker compose up -d --build
   ```

## 2. Move to a Cloud Linux VPS (Hetzner / Contabo — ~₹1,000/month)
1. Provision an Ubuntu 24.04 VPS (8 vCPU, 16 GB RAM, 200 GB SSD).
2. Install Docker + Docker Compose:
   ```bash
   curl -fsSL https://get.docker.com | sh
   ```
3. Clone the repo and copy your `workspaces/` (`RivaanshPrep/`, `GramGyanKendra/`, `Brainora/`):
   ```bash
   git clone --depth 1 https://github.com/RahulTantiSoftware/social-studio.git
   cd social-studio/infra/worker
   cp .env.example .env
   nano .env
   ```
4. Start the 24/7 sandboxed worker:
   ```bash
   docker compose up -d --build
   docker compose logs -f
   ```
5. Turn off your local PC — the Cloud VPS stays connected 24/7!

## 3. Google Flow AI Video Studio (100% Docker Chrome + `chrome-devtools-mcp`)
`docker-compose.yml` also runs a sidecar `flow-browser` container (`Google Chrome Stable` + `Xvfb` + localhost-only `noVNC` on `http://127.0.0.1:6080`) connected privately to `social-studio-worker` via a per-turn ephemeral CDP Firewall (`flowProxy.js`).
1. First-time Google AI Pro/Ultra sign-in (starts in clean `login` mode with zero debugging flags):
   - Open `http://127.0.0.1:6080` in your browser and sign into `https://flow.google.com/`.
2. Switch to Automation mode (keeps your signed-in `/data/chrome-profile` cookies):
   ```bash
   docker exec social-studio-flow-browser flow-mode auto
   ```
3. If Google ever asks for 2FA/re-login later:
   ```bash
   docker exec social-studio-flow-browser flow-mode login
   # Sign in at http://127.0.0.1:6080, then switch back:
   docker exec social-studio-flow-browser flow-mode auto
   ```
