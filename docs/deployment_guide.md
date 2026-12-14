# QuantumEdge deployment on Amazon Linux 2023

This guide deploys QuantumEdge to Amazon EC2 on **Amazon Linux 2023** and serves it at **https://quantumedge.duckdns.org/**. The project uses MongoDB Atlas; there is no MongoDB container to install.

## 1. Prepare the EC2 instance and DNS

Launch an Amazon Linux 2023 instance. Use an x86_64 instance with at least 4 GiB of RAM; 8 GiB is recommended for building all services on the instance. Add swap if the build host has limited memory. Attach an Elastic IP so the address remains stable, then set the DuckDNS `quantumedge` IPv4 record to that address. Confirm that `quantumedge.duckdns.org` resolves to the instance before requesting the TLS certificate.

Configure the instance security group:

| Protocol | Port | Source | Purpose |
|---|---:|---|---|
| TCP | 22 | Your IP | SSH administration |
| TCP | 80 | `0.0.0.0/0` | HTTP and Let's Encrypt validation |
| TCP | 443 | `0.0.0.0/0` | HTTPS application traffic |
| TCP and UDP | 3478 | `0.0.0.0/0` | WebRTC TURN/STUN |
| UDP | 49152-49252 | `0.0.0.0/0` | WebRTC media relay range |

Do not expose ports 4000 or 5173 publicly. Nginx serves the frontend and proxies API and WebSocket traffic.

## 2. Connect and clone the repository

From a local terminal, connect as the Amazon Linux default user:

```bash
ssh -i /path/to/key.pem ec2-user@<EC2_PUBLIC_IP>
```

On the instance:

```bash
git clone https://github.com/Ashutosh-kumar-06/QuantumEdge.git
cd QuantumEdge
bash setup-ec2.sh
```

The script installs Docker and the Docker Compose CLI plugin. On its first run, it creates `.env` from `.env.example` and stops so you can configure it. It targets Amazon Linux 2023 and supports both x86_64 and aarch64.

## 3. Configure the single root `.env`

Edit the root environment file:

```bash
nano .env
chmod 600 .env
```

Set the following production values:

- `MONGO_URI`: your MongoDB Atlas connection string, including the production database name. Add the EC2 public IP or Elastic IP to Atlas Network Access.
- `FIREBASE_PROJECT_ID` and `FIREBASE_SERVICE_ACCOUNT`: server-side Firebase Admin credentials. Store the service account JSON as a single-line JSON value.
- All `VITE_FIREBASE_*` values: Firebase web app configuration. Add `quantumedge.duckdns.org` to Firebase Authentication's authorized domains.
- `ALLOWED_ORIGINS=https://quantumedge.duckdns.org`
- `VITE_API_URL=` (leave empty). The frontend will use the same HTTPS origin, and Nginx routes API and WebSocket requests.
- `RABBITMQ_USER`, `RABBITMQ_PASSWORD`, `TURN_USERNAME`, and `TURN_PASSWORD`: set unique, strong values. Make `RABBITMQ_URL` match the RabbitMQ username and password.
- Optional service keys such as `GEMINI_API_KEY`, `OPENAI_API_KEY`, `RAZORPAY_*`, and `RESEND_API_KEY` only when those features are enabled.

Keep `.env` private and do not commit it. The frontend's `VITE_*` values are embedded in the built browser bundle; never put server secrets in `VITE_*` variables.

## 4. Issue the HTTPS certificate

The Compose Nginx service expects the certificate files to exist before it starts. Ensure the security group allows inbound TCP port 80 and that DNS points to this instance. Install Certbot and request the certificate with standalone validation before starting the full stack:

```bash
sudo dnf install -y certbot
sudo certbot certonly --standalone \
  -d quantumedge.duckdns.org \
  --email <YOUR_EMAIL> \
  --agree-tos --no-eff-email
```

If an older QuantumEdge deployment already has Nginx bound to port 80, stop that Nginx service before running Certbot, then start the stack again afterward.

## 5. Build and start QuantumEdge

Run the setup script again from the repository directory:

```bash
bash setup-ec2.sh
```

It validates the Compose configuration, builds and starts the services, waits for the API health check, and seeds the curriculum in Atlas. Check the deployment:

```bash
sudo docker compose ps
sudo docker compose logs --tail=100 api-gateway nginx
```

Open [https://quantumedge.duckdns.org/](https://quantumedge.duckdns.org/). To verify the API through the reverse proxy, open [https://quantumedge.duckdns.org/api/curriculum](https://quantumedge.duckdns.org/api/curriculum).

## 6. Renew the TLS certificate

Amazon Linux 2023 provides Certbot through DNF. Configure renewal hooks so the Nginx container releases port 80 during standalone validation and starts again after renewal. These commands assume the repository is at `/home/ec2-user/QuantumEdge`:

```bash
sudo mkdir -p /etc/letsencrypt/renewal-hooks/pre /etc/letsencrypt/renewal-hooks/post
sudo tee /etc/letsencrypt/renewal-hooks/pre/stop-quantumedge-nginx.sh >/dev/null <<'EOF'
#!/bin/bash
docker compose --project-directory /home/ec2-user/QuantumEdge -f /home/ec2-user/QuantumEdge/docker-compose.yml stop nginx || true
EOF
sudo tee /etc/letsencrypt/renewal-hooks/post/start-quantumedge-nginx.sh >/dev/null <<'EOF'
#!/bin/bash
docker compose --project-directory /home/ec2-user/QuantumEdge -f /home/ec2-user/QuantumEdge/docker-compose.yml up -d nginx || true
EOF
sudo chmod 755 /etc/letsencrypt/renewal-hooks/pre/stop-quantumedge-nginx.sh /etc/letsencrypt/renewal-hooks/post/start-quantumedge-nginx.sh
sudo systemctl enable --now certbot-renew.timer
```

Test renewal with `sudo certbot renew --dry-run`. The pre-hook briefly stops the Nginx container during validation. Docker is enabled at boot, and the Compose services use restart policies, so the stack starts again after an instance reboot.

## Useful operations

Run these from the repository directory:

```bash
# Show service status
sudo docker compose ps

# Follow application logs
sudo docker compose logs -f api-gateway
sudo docker compose logs -f nginx

# Restart services after changing server environment values
sudo docker compose up -d --force-recreate api-gateway

# Rebuild after changing frontend code or VITE_* values
sudo docker compose up -d --build frontend

# Pull and deploy the latest repository changes
git pull
bash setup-ec2.sh
```

The frontend's `VITE_*` configuration is read at build time, so rebuild the frontend after changing any of those values.