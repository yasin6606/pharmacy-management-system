# Runs as root on the Azure VM. deploy.sh puts the variables in front and sends it; do not run it by hand.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
umask 077

APP=/opt/pharmacy

if ! docker compose version >/dev/null 2>&1; then
  cloud-init status --wait >/dev/null || true
  apt-get -qq -o DPkg::Lock::Timeout=600 update
  apt-get -qq -y -o DPkg::Lock::Timeout=600 install docker.io docker-compose-v2 >/dev/null
  systemctl enable --now docker
fi

# 1 GB of memory leaves little room for spikes
if ! swapon --show=NAME --noheadings | grep -qx /swapfile; then
  [[ -f /swapfile ]] || { fallocate -l 2G /swapfile && mkswap /swapfile >/dev/null; }
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi

mkdir -p "$APP"
cd "$APP"
touch .env
current() { sed -n "s/^$1=//p" .env | tail -n 1; }

DATABASE_PASSWORD="${NEW_DATABASE_PASSWORD:-$(current DATABASE_PASSWORD)}"
JWT_SECRET="$(current JWT_SECRET)"
[[ -n "$DATABASE_PASSWORD" ]] || { echo "No database password on this server. Run: deploy.sh deploy <region>"; exit 1; }
[[ -n "$JWT_SECRET" ]] || JWT_SECRET="$(openssl rand -hex 48)"

# Settings added by hand, such as TITAK_API_KEY, stay
MANAGED='^(IMAGE_PREFIX|IMAGE_TAG|SITE_ADDRESS|DATABASE_HOST|DATABASE_NAME|DATABASE_USERNAME|DATABASE_PASSWORD|JWT_SECRET)='
{
  grep -Ev "$MANAGED" .env || true
  for name in IMAGE_PREFIX IMAGE_TAG SITE_ADDRESS DATABASE_HOST DATABASE_NAME DATABASE_USERNAME DATABASE_PASSWORD JWT_SECRET; do
    echo "$name=${!name}"
  done
} >.env.new
mv .env.new .env

base64 -d <<<"$COMPOSE_B64" >docker-compose.yaml
base64 -d <<<"$CADDYFILE_B64" >Caddyfile
chmod 644 Caddyfile

docker compose pull --quiet
if ! docker compose up -d --remove-orphans --quiet-pull --wait --wait-timeout 240 >/tmp/pharmacy-up.log 2>&1; then
  tail -n 15 /tmp/pharmacy-up.log
  docker compose logs --no-color --tail 15 backend
  exit 1
fi
docker compose restart caddy >/dev/null 2>&1 # picks up a changed Caddyfile
docker image prune -f >/dev/null
docker compose ps --format 'table {{.Service}}\t{{.Status}}'
echo PHARMACY_INSTALLED
