#!/usr/bin/env bash
set -e

# ==============================================================================
# Social Studio - Automated Production Deployment Script for Google Cloud VM
# Domain: studio.rivaanshprep.com (coexists cleanly with www.rivaanshprep.com)
# Stack: Nginx + Bundled Next.js PWA + Spring Boot (Java 21, port 8090) + H2 + R2
# ==============================================================================

DOMAIN="studio.rivaanshprep.com"
APP_DIR="/opt/social-studio"
SERVICE_NAME="social-studio-backend"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "=========================================================="
echo "🚀 Deploying Social Studio for $DOMAIN (port 8090)"
echo "=========================================================="

# 0. Free disk space safely on the server
echo "🧹 [0/5] Cleaning temporary logs & apt cache..."
sudo apt-get clean 2>/dev/null || true
sudo journalctl --vacuum-size=50M 2>/dev/null || true
sudo rm -rf /var/log/*.gz /var/log/*.[0-9] 2>/dev/null || true
df -h /

# 1. Prepare /opt/social-studio directory
echo "📁 [1/5] Preparing $APP_DIR..."
sudo mkdir -p "$APP_DIR/data"
sudo chown -R "$USER:$USER" "$APP_DIR"

# 2. Deploy pre-compiled single JAR (Next.js PWA + Spring Boot bundled)
echo "☕ [2/5] Deploying social-studio.jar..."
if [ -f "$SCRIPT_DIR/release/social-studio.jar" ]; then
    cp "$SCRIPT_DIR/release/social-studio.jar" "$APP_DIR/social-studio.jar"
elif [ -f "$SCRIPT_DIR/dist/social-studio.jar" ]; then
    cp "$SCRIPT_DIR/dist/social-studio.jar" "$APP_DIR/social-studio.jar"
else
    echo "❌ ERROR: release/social-studio.jar not found! Run build_release.ps1 on your PC first."
    exit 1
fi

# Ensure .env.prod exists (secrets live only on the VM, never in Git)
if [ ! -f "$APP_DIR/.env.prod" ]; then
    cp "$SCRIPT_DIR/infra/.env.prod.example" "$APP_DIR/.env.prod"
    chmod 600 "$APP_DIR/.env.prod"
    echo "⚠️  Created $APP_DIR/.env.prod from template."
    echo "   Edit it now with your secrets: nano $APP_DIR/.env.prod"
    echo "   Then re-run: bash $SCRIPT_DIR/deploy_gcp.sh"
    exit 0
fi

# 3. Configure Systemd Service on 127.0.0.1:8090 (zero conflict with 8080/8085)
echo "⚙️  [3/5] Configuring Systemd Service ($SERVICE_NAME)..."
sudo tee "/etc/systemd/system/${SERVICE_NAME}.service" > /dev/null << EOF
[Unit]
Description=Social Studio Backend & PWA (studio.rivaanshprep.com)
After=syslog.target network.target

[Service]
User=$USER
WorkingDirectory=$APP_DIR
EnvironmentFile=$APP_DIR/.env.prod
ExecStart=/usr/bin/java -Xms128m -Xmx512m -Djava.security.egd=file:/dev/./urandom -jar $APP_DIR/social-studio.jar --server.port=8090 --server.address=127.0.0.1
SuccessExitStatus=143
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable "$SERVICE_NAME"
sudo systemctl restart "$SERVICE_NAME"

# 4. Configure Nginx site for studio.rivaanshprep.com (never touches rivaanshprep!)
# Note: /etc/letsencrypt/live is root-only (0700), so ALWAYS check with `sudo test -f`!
echo "🌐 [4/5] Configuring Nginx for $DOMAIN..."
if sudo test -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem"; then
    echo "🔒 Existing SSL certificate found for $DOMAIN!"
    sudo tee "/etc/nginx/sites-available/$DOMAIN" > /dev/null << EOF
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;
    return 301 https://\$host\$request_uri;
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name $DOMAIN;

    ssl_certificate /etc/letsencrypt/live/$DOMAIN/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 250M;

    location = /api/events {
        proxy_pass http://127.0.0.1:8090;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
    }

    location /ws/ {
        proxy_pass http://127.0.0.1:8090;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }

    location ~ ^/api/media/.+/stream$ {
        proxy_pass http://127.0.0.1:8090;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 600s;
    }

    location / {
        proxy_pass http://127.0.0.1:8090;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 300s;
    }
}
EOF
else
    echo "⚠️  No SSL cert yet for $DOMAIN — setting up HTTP first..."
    sudo tee "/etc/nginx/sites-available/$DOMAIN" > /dev/null << EOF
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;

    client_max_body_size 250M;

    location = /api/events {
        proxy_pass http://127.0.0.1:8090;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
    }

    location /ws/ {
        proxy_pass http://127.0.0.1:8090;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }

    location ~ ^/api/media/.+/stream$ {
        proxy_pass http://127.0.0.1:8090;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 600s;
    }

    location / {
        proxy_pass http://127.0.0.1:8090;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 300s;
    }
}
EOF
fi

sudo ln -sf "/etc/nginx/sites-available/$DOMAIN" "/etc/nginx/sites-enabled/$DOMAIN"
sudo nginx -t
sudo systemctl reload nginx

# 5. Issue SSL cert automatically on first deploy
if ! sudo test -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem"; then
    echo "🔒 [5/5] Issuing Let's Encrypt HTTPS certificate for $DOMAIN..."
    sudo certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --redirect || \
        echo "⚠️  Run manually: sudo certbot --nginx -d $DOMAIN"
fi

echo ""
echo "=========================================================="
echo "🎉 SUCCESS: Social Studio is live at https://$DOMAIN"
echo "=========================================================="
echo "Health:  curl -s https://$DOMAIN/api/health"
echo "Service: sudo systemctl status $SERVICE_NAME"
echo "Logs:    sudo journalctl -u $SERVICE_NAME -f"
echo "=========================================================="
