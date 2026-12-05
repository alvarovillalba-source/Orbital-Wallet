#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

stage=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
project=$(cd -- "${1:-$HOME/orbital-wallet}" && pwd)
cd "$project"

if [[ ! -f .env || ! -f compose.yaml ]]; then
  echo "No encuentro .env y compose.yaml en $project." >&2
  exit 1
fi

# Preserve the existing JSON deployment and migrate its files and database
# with the dedicated rollback-capable migration routine.
if ! grep -Eq '^[[:space:]]+ORBITAL_MONGO_HOST:' compose.yaml; then
  exec bash "$stage/scripts/deploy-mongo.sh" "$project"
fi

old_app=$(sudo docker compose ps -q app)
if [[ -z $old_app ]]; then
  echo 'No encuentro un contenedor app activo en Docker Compose.' >&2
  exit 1
fi

stamp=$(date -u +%Y%m%dT%H%M%SZ)
backup="$HOME/orbital-app-update-$stamp"
mkdir -m 700 "$backup"
sudo docker compose exec -T app node -e "fetch('http://127.0.0.1:4173/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

old_image=$(sudo docker inspect --format '{{.Config.Image}}' "$old_app")
rollback_image="orbital-wallet-rollback:$stamp"
sudo docker tag "$old_image" "$rollback_image"
tar -C "$project" -czf "$backup/source.tar.gz" \
  --exclude='./.git' --exclude='./.env' --exclude='./node_modules' \
  --exclude='./dist' --exclude='./data' --exclude='./public/document-assets' .
cp -p .env "$backup/.env"
ready_to_rollback=1

rollback() {
  local status=$?
  trap - ERR
  if [[ $ready_to_rollback == 1 ]]; then
    set +e
    tar -C "$project" -xzf "$backup/source.tar.gz"
    cp -p "$backup/.env" "$project/.env"
    sudo docker tag "$rollback_image" "$old_image"
    sudo docker compose up -d --no-deps --no-build --force-recreate --wait --wait-timeout 120 app
    echo "Falló la actualización; restauré la versión anterior. Respaldo: $backup" >&2
  fi
  exit "$status"
}
trap rollback ERR

key_count=$(grep -c '^ORBITAL_TOTP_ENCRYPTION_KEY=' .env || true)
if (( key_count > 1 )); then
  echo 'Hay varias entradas ORBITAL_TOTP_ENCRYPTION_KEY en .env.' >&2
  exit 1
fi
totp_key=$(sed -n 's/^ORBITAL_TOTP_ENCRYPTION_KEY=//p' .env)
if [[ -z $totp_key ]]; then
  sed -i '/^ORBITAL_TOTP_ENCRYPTION_KEY=/d' .env
  printf 'ORBITAL_TOTP_ENCRYPTION_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
elif [[ ! $totp_key =~ ^[[:xdigit:]]{64}$ ]]; then
  echo 'ORBITAL_TOTP_ENCRYPTION_KEY debe contener 64 caracteres hexadecimales.' >&2
  exit 1
fi
chmod 600 .env

# The staging clone is a verified GitHub branch; archive only tracked source.
git -C "$stage" archive --format=tar HEAD | tar -C "$project" -xf -
sudo docker compose config --quiet
if sudo docker compose config --services | grep -qx mongo; then
  sudo docker compose up -d --wait --wait-timeout 150 mongo
fi
sudo docker compose build app
sudo docker compose up -d --no-deps --force-recreate --wait --wait-timeout 120 app
sudo docker compose exec -T app node -e "fetch('http://127.0.0.1:4173/api/health').then(r=>{if(!r.ok)process.exit(1);console.log('API saludable')}).catch(()=>process.exit(1))"

ready_to_rollback=0
trap - ERR
sudo docker compose ps app
echo "Actualización completada. Respaldo de código: $backup"
