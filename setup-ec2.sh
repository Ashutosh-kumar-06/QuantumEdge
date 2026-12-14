#!/usr/bin/env bash
# Provision Docker/Compose and deploy QuantumEdge on Amazon Linux 2023.
# Run from the cloned repository as ec2-user: bash setup-ec2.sh
set -Eeuo pipefail

DOMAIN="quantumedge.duckdns.org"
ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if [[ "$(id -u)" -eq 0 ]]; then
  echo "Run this script as ec2-user, without sudo. It will use sudo where needed." >&2
  exit 1
fi

if [[ ! -r /etc/os-release ]]; then
  echo "Cannot identify the operating system." >&2
  exit 1
fi
# shellcheck disable=SC1091
source /etc/os-release
if [[ "${ID:-}" != "amzn" || "${VERSION_ID:-}" != 2023* ]]; then
  echo "This script targets Amazon Linux 2023. Detected: ${PRETTY_NAME:-unknown}." >&2
  exit 1
fi

printf 'Preparing QuantumEdge on %s...\n' "$PRETTY_NAME"
sudo dnf update -y
sudo dnf install -y docker git
if ! command -v curl >/dev/null 2>&1; then
  # Amazon Linux 2023 ships curl-minimal by default. Installing the full curl
  # package alongside it causes a DNF package conflict.
  sudo dnf install -y curl-minimal
fi
sudo systemctl enable --now docker
sudo usermod -aG docker ec2-user

# Amazon Linux 2023's Docker package may not provide the Compose CLI plugin.
if ! sudo docker compose version >/dev/null 2>&1; then
  case "$(uname -m)" in
    x86_64) compose_arch="x86_64" ;;
    aarch64) compose_arch="aarch64" ;;
    *) echo "Unsupported CPU architecture: $(uname -m)" >&2; exit 1 ;;
  esac
  plugin_dir="/usr/local/lib/docker/cli-plugins"
  plugin_tmp="$(mktemp)"
  trap 'rm -f "$plugin_tmp"' EXIT
  curl -fsSL "https://github.com/docker/compose/releases/latest/download/docker-compose-linux-${compose_arch}" -o "$plugin_tmp"
  sudo install -D -m 0755 "$plugin_tmp" "${plugin_dir}/docker-compose"
  rm -f "$plugin_tmp"
  trap - EXIT
fi
sudo docker compose version

if [[ ! -f "$ROOT_DIR/.env" ]]; then
  cp "$ROOT_DIR/.env.example" "$ROOT_DIR/.env"
  chmod 600 "$ROOT_DIR/.env"
  echo "Created .env from .env.example. Fill in Atlas, Firebase, RabbitMQ, TURN, and Vite values, then run this script again."
  exit 1
fi
chmod 600 "$ROOT_DIR/.env"

if [[ ! -s "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem" || ! -s "/etc/letsencrypt/live/${DOMAIN}/privkey.pem" ]]; then
  cat >&2 <<EOF
A Let's Encrypt certificate for ${DOMAIN} is required before the HTTPS Nginx container can start.
Point DuckDNS to this EC2 instance, allow inbound TCP port 80, then run:
  sudo dnf install -y certbot
  sudo certbot certonly --standalone -d ${DOMAIN} --email YOUR_EMAIL --agree-tos --no-eff-email
Then rerun: bash setup-ec2.sh
EOF
  exit 1
fi

compose=(sudo docker compose --project-directory "$ROOT_DIR" -f "$ROOT_DIR/docker-compose.yml")
"${compose[@]}" config --quiet
"${compose[@]}" up -d --build --remove-orphans --wait --wait-timeout 600
"${compose[@]}" exec -T api-gateway node seed.js

printf '\nQuantumEdge is deployed at https://%s\n' "$DOMAIN"
printf 'Check services with: sudo docker compose -f %s/docker-compose.yml ps\n' "$ROOT_DIR"
