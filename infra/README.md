# Deploy Social Studio to `https://studio.rivaanshprep.com` (Google Cloud)

Your main site runs on `www.rivaanshprep.com`. This deploys **Social Studio** cleanly on the subdomain **`studio.rivaanshprep.com`** with automatic HTTPS, persistent H2 storage, nightly H2 backups to Cloudflare R2, and outbound WSS from your Windows PC.

---

## Step 1 — DNS Record (Cloudflare / Domain Registrar for `rivaanshprep.com`)
Add one **`A` record** for your subdomain:
- **Type**: `A`
- **Name**: `studio` (creates `studio.rivaanshprep.com`)
- **IPv4 address**: `<YOUR_GCP_VM_EXTERNAL_IP>`
- **Proxy status**: **DNS only (Grey Cloud)** while Caddy issues the Let's Encrypt HTTPS certificate *(you can keep it DNS-only for clean long-lived WebSockets + SSE)*.

---

## Step 2 — Add Production OAuth Redirect URIs (1-time)
1. **Google Cloud Console (Google Auth Platform → Clients → Social Studio Web)**:
   - Add Authorized redirect URI:
     `https://studio.rivaanshprep.com/api/oauth/youtube/callback`
2. **Meta for Developers (App `28314332094910060` → Facebook Login / Unified Login → Valid OAuth Redirect URIs)**:
   - Add BOTH HTTPS URLs:
     - `https://studio.rivaanshprep.com/api/oauth/facebook/callback`
     - `https://studio.rivaanshprep.com/api/oauth/instagram/callback`
   *(Because this is real `https://`, Meta's Unified Instagram Login works too!)*

---

## Step 3 — Deploy on the SAME GCP VM as `www.rivaanshprep.com`

Because `www.rivaanshprep.com` already uses ports `80`/`443` (and possibly `3000`/`8080`), use **`docker-compose.shared-vm.yml`**, which binds Social Studio cleanly to **`127.0.0.1:8090`** (Spring Boot) and **`127.0.0.1:3010`** (Next.js) with zero port conflicts:

```bash
cd ~/social-studio/infra
cp .env.prod.example .env.prod
nano .env.prod   # paste your secrets

# Start Social Studio containers on 127.0.0.1:8090 and 127.0.0.1:3010
docker compose -f docker-compose.shared-vm.yml --env-file .env.prod up -d --build
```

### Route `studio.rivaanshprep.com` through your existing Reverse Proxy

- **If your VM uses Nginx** (most common):
  ```bash
  sudo cp ~/social-studio/infra/nginx-studio.rivaanshprep.com.conf /etc/nginx/sites-available/studio.rivaanshprep.com
  sudo ln -s /etc/nginx/sites-available/studio.rivaanshprep.com /etc/nginx/sites-enabled/
  sudo nginx -t && sudo systemctl reload nginx
  sudo certbot --nginx -d studio.rivaanshprep.com
  ```

- **If your VM uses Caddy** (append to your existing `/etc/caddy/Caddyfile` and `sudo systemctl reload caddy`):
  ```caddy
  studio.rivaanshprep.com {
      handle /api/events {
          reverse_proxy 127.0.0.1:8090 {
              flush_interval -1
          }
      }
      handle /api/* {
          reverse_proxy 127.0.0.1:8090
      }
      handle /ws/* {
          reverse_proxy 127.0.0.1:8090
      }
      handle {
          reverse_proxy 127.0.0.1:3010
      }
  }
  ```

Verify live at:
- `https://studio.rivaanshprep.com/api/health` → `{"status":"UP"}`
- `https://studio.rivaanshprep.com` → Login screen (installable as a PWA on all 4 phones!)

---

## Step 4 — Connect Your Windows PC to `studio.rivaanshprep.com`
On your Windows PC (where Antigravity runs), run:
```powershell
cd "c:\Social Media app\pc-connector"
.\start-prod.ps1 -ConnectorToken "<SAME_CONNECTOR_TOKEN_FROM_ENV_PROD>"
```
Your header badge on all 4 phones at `https://studio.rivaanshprep.com` will immediately turn green (**PC Online**)!
