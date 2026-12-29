# Social Studio — Docker Deployment Guide

Deploy the entire Social Studio platform (Spring Boot Backend + Next.js Mobile PWA + Automatic HTTPS) onto any Linux VPS or GCP VM in **5 minutes** with zero manual Java/Node installation.

---

## Architecture

- **`server`** (`server/Dockerfile`): Java 21 Spring Boot API, SSE live feed, WebSocket connector hub (`/ws/connector`), and persistent H2 volume (`h2_data:/data`). Runs non-root with build-time secret-leak protection (`application-local.*` is stripped & rejected).
- **`web`** (`web/Dockerfile`): Multi-stage Next.js static export (`output: "export"`) served by lightweight `nginx:1.27-alpine` (~25 MB) on port `3000` with immutable asset caching & `/healthz`.
- **`caddy`** (`infra/Caddyfile`, standalone mode): Automatic Let's Encrypt HTTPS, unbuffered SSE (`/api/events`), WebSocket upgrade (`/ws/*`), and 500 MB upload limit.
- **`studio-worker` + `flow-browser`** (`infra/worker/`): GPU 0 video rendering (`h264_nvenc`), Remotion 4 + HyperFrames + Manim, centralized `studio-edit` V6 queue daemon, and Google Flow Chrome bridge.

---

## Option 1: Standalone Fresh Linux Server (Recommended — Auto HTTPS)

Point your domain DNS (`A` record, e.g. `studio.yourdomain.com`) to your server IP, then run:

```bash
git clone <YOUR_REPO_URL> /opt/social-studio
cd /opt/social-studio

# 1. First run auto-creates .env.prod with strong random JWT/AES/CONNECTOR secrets
bash deploy/docker-deploy.sh

# 2. Fill in APP_DOMAIN, APP_ADMIN_PASSWORD, Google OAuth (Drive + YouTube), Meta, Razorpay
nano .env.prod

# 3. Build & launch Caddy (80/443 HTTPS) + Server + Web PWA
bash deploy/docker-deploy.sh
```

Verify health:
```bash
curl -fsS https://studio.yourdomain.com/api/health
```

---

## Option 2: Shared VM Behind Existing Host Nginx (Zero Port Conflict)

If another website already owns ports `80`/`443` on the same VM:

```bash
cd /opt/social-studio
bash deploy/docker-deploy.sh --shared-vm
```

This binds:
- Backend API/WS -> `127.0.0.1:8090`
- Frontend Web PWA -> `127.0.0.1:3010`

Wire Host Nginx in 3 commands using the ready template:
```bash
sudo cp infra/nginx-docker-shared-vm.conf /etc/nginx/sites-available/studio.yourdomain.com
sudo sed -i 's/studio.yourdomain.com/YOUR_REAL_DOMAIN/g' /etc/nginx/sites-available/studio.yourdomain.com
sudo ln -sf /etc/nginx/sites-available/studio.yourdomain.com /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d YOUR_REAL_DOMAIN
```

---

## Option 3: GPU Render Worker + Flow Browser

### A. Windows PC (WSL2 + NVIDIA RTX GPU 0)
```bash
cd infra/worker
cp .env.example .env && nano .env
docker compose up -d --build
```

### B. Dedicated Native Linux NVIDIA GPU Server (Ubuntu + NVIDIA Container Toolkit)
```bash
cd infra/worker
cp .env.example .env && nano .env
docker compose -f docker-compose.linux-gpu.yml up -d --build
```

One-time Google Flow sign-in over SSH tunnel (never expose port `6080` publicly!):
```bash
ssh -L 6080:127.0.0.1:6080 user@your-gpu-server
# Open http://localhost:6080 in your browser, sign into flow.google.com, then close tunnel.
```

---

## Zero-Hassle Updates & Backups

### Update to Latest Git Commit
```bash
cd /opt/social-studio
bash deploy/docker-deploy.sh --pull            # standalone mode
# or:
bash deploy/docker-deploy.sh --shared-vm --pull
```

### Backup Persistent H2 Database Volume
```bash
docker run --rm \
  -v social-studio_h2_data:/data:ro \
  -v "$(pwd)/backups":/backup \
  alpine tar czf "/backup/h2-backup-$(date +%F-%H%M).tar.gz" -C /data .
```

### Useful Operations
```bash
docker compose ps
docker compose logs -f server
docker compose logs -f web
```
