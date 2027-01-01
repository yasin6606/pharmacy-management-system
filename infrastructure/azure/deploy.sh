#!/usr/bin/env bash
# Create or update the pharmacy app on Azure. Safe to run again: existing resources are kept.
#
#   ./deploy.sh regions             List the regions this subscription may use
#   ./deploy.sh deploy <region>     Create everything, or repair an earlier run
#   ./deploy.sh update              Install the newest images and the config files next to this script
#
# Needs the Azure CLI, signed in (`az login`). Azure Cloud Shell has both already.
# Optional: RESOURCE_GROUP, IMAGE_PREFIX, IMAGE_TAG, DB_LOCATION (if the region refuses PostgreSQL).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RG="${RESOURCE_GROUP:-pharmacy-rg}"
IMAGE_PREFIX="${IMAGE_PREFIX:-ghcr.io/yasin6606/pharmacy-management-system}"
IMAGE_TAG="${IMAGE_TAG:-latest}"
VM=pharmacy-vm
IP=pharmacy-ip
DB_NAME=pharmacy_db
DB_USER=pharmacy

export AZURE_CORE_ONLY_SHOW_ERRORS=true

fail() { echo "ERROR: $*" >&2; exit 1; }
step() { echo "==> $*"; }
exists() { [[ -n "$("$@" --query id -o tsv 2>/dev/null)" ]]; }

command -v az >/dev/null || fail "Azure CLI not found. Use Azure Cloud Shell: https://shell.azure.com"
SUBSCRIPTION="$(az account show --query id -o tsv 2>/dev/null)" || fail "Not signed in. Run: az login"

# DNS and database names are unique across Azure; the same subscription always gets the same ones
SUFFIX="$(printf '%s' "$SUBSCRIPTION" | sha256sum | cut -c1-8)"
DB_SERVER="pharmacy-db-$SUFFIX"

allowed_regions() {
  az policy assignment list --disable-scope-strict-match \
    --query "[].parameters.*.value[]" -o tsv 2>/dev/null | tr '\t' '\n' | grep -E '^[a-z0-9]+$' | sort -u || true
}

# Install or refresh the app on the VM. $1 = database password, empty to keep the current one.
install_app() {
  local db_password="$1" site db_host script message
  site="$(az network public-ip show -g "$RG" -n "$IP" --query dnsSettings.fqdn -o tsv)"
  db_host="$(az postgres flexible-server show -g "$RG" -n "$DB_SERVER" --query fullyQualifiedDomainName -o tsv)"
  script="$(mktemp)"
  # shellcheck disable=SC2064
  trap "rm -f '$script'" EXIT
  chmod 600 "$script"

  {
    echo "#!/bin/bash"
    printf '%s=%q\n' \
      SITE_ADDRESS "$site" DATABASE_HOST "$db_host" DATABASE_NAME "$DB_NAME" DATABASE_USERNAME "$DB_USER" \
      NEW_DATABASE_PASSWORD "$db_password" IMAGE_PREFIX "$IMAGE_PREFIX" IMAGE_TAG "$IMAGE_TAG" \
      COMPOSE_B64 "$(base64 <"$HERE/docker-compose.yaml" | tr -d '\n')" \
      CADDYFILE_B64 "$(base64 <"$HERE/Caddyfile" | tr -d '\n')"
    cat "$HERE/install-on-vm.sh"
  } >"$script"

  step "Installing the app on the server (a few minutes)"
  message="$(az vm run-command invoke -g "$RG" -n "$VM" --command-id RunShellScript \
    --scripts "@$script" --query "value[0].message" -o tsv)"
  echo "$message"
  # Azure reports success even when the script on the server fails
  grep -q '^PHARMACY_INSTALLED$' <<<"$message" || fail "The app did not start. See the output above."

  step "Waiting for HTTPS"
  if curl -fsS --retry 20 --retry-delay 5 --retry-all-errors -o /dev/null "https://$site/health"; then
    echo "The app is running: https://$site"
  else
    fail "https://$site/health does not answer. The certificate can take some minutes; try it in a browser."
  fi
}

deploy() {
  local location="$1" db_location password
  db_location="${DB_LOCATION:-$location}"
  password="Px9$(openssl rand -hex 24)"

  step "Registering Azure services (slow the first time)"
  for ns in Microsoft.Compute Microsoft.Network Microsoft.DBforPostgreSQL; do
    az provider register --namespace "$ns" --wait
  done

  step "Resource group $RG"
  [[ "$(az group exists -n "$RG")" == true ]] || az group create -n "$RG" -l "$location" -o none

  step "Public IP address"
  exists az network public-ip show -g "$RG" -n "$IP" ||
    az network public-ip create -g "$RG" -n "$IP" -l "$location" --sku Standard --version IPv4 \
      --allocation-method Static --dns-name "pharmacy-$SUFFIX" -o none
  local address
  address="$(az network public-ip show -g "$RG" -n "$IP" --query ipAddress -o tsv)"

  step "PostgreSQL server $DB_SERVER (about 5 minutes the first time)"
  if exists az postgres flexible-server show -g "$RG" -n "$DB_SERVER"; then
    az postgres flexible-server update -g "$RG" -n "$DB_SERVER" --admin-password "$password" -o none
  else
    # Size and storage are the ones in the free allowance
    az postgres flexible-server create -g "$RG" -n "$DB_SERVER" -l "$db_location" --yes \
      --tier Burstable --sku-name Standard_B1ms --storage-size 32 --storage-auto-grow Disabled \
      --version 16 --backup-retention 7 --public-access None \
      --admin-user "$DB_USER" --admin-password "$password" -o none
  fi
  # Only the app server may connect
  az postgres flexible-server firewall-rule create -g "$RG" -s "$DB_SERVER" -n app-server \
    --start-ip-address "$address" --end-ip-address "$address" -o none
  # Azure refuses extensions that are not listed; the first migration needs this one
  az postgres flexible-server parameter set -g "$RG" -s "$DB_SERVER" -n azure.extensions -v UUID-OSSP -o none
  exists az postgres flexible-server db show -g "$RG" -s "$DB_SERVER" -n "$DB_NAME" ||
    az postgres flexible-server db create -g "$RG" -s "$DB_SERVER" -n "$DB_NAME" -o none

  step "Server $VM"
  # Size and disk are the ones in the free allowance. SSH stays closed: `az vm run-command` replaces it.
  exists az vm show -g "$RG" -n "$VM" ||
    az vm create -g "$RG" -n "$VM" -l "$location" --image Ubuntu2404 --size Standard_B2ats_v2 \
      --storage-sku Premium_LRS --os-disk-size-gb 64 --public-ip-address "$IP" --nsg-rule NONE \
      --admin-username azureuser --generate-ssh-keys -o none
  az vm open-port -g "$RG" -n "$VM" --port 80,443 --priority 1010 -o none

  install_app "$password"
}

case "${1:-}" in
  regions)
    regions="$(allowed_regions)"
    [[ -n "$regions" ]] && echo "$regions" || echo "No region limit found; any Azure region should work."
    ;;
  deploy)
    [[ -n "${2:-}" ]] || fail "Name a region, for example: $0 deploy italynorth. List yours with: $0 regions"
    deploy "$2"
    ;;
  update)
    install_app ""
    ;;
  *)
    sed -n '2,9p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac
