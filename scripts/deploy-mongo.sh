#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

stage=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
project=$(cd -- "${1:-$HOME/orbital-wallet}" && pwd)
cd "$project"

mapfile -d '' files < <(git -C "$stage" ls-files -z -- . \
  ':!:node_modules' ':!:node_modules/**' ':!:data' ':!:data/**' \
  ':!:public/document-assets' ':!:public/document-assets/**')
stamp=$(date -u +%Y%m%dT%H%M%SZ)
backup="$HOME/orbital-migration-$stamp"
mkdir -m 700 "$backup"
exec 9>"$project/.mongo-deploy.lock"
flock -n 9

old_app=$(sudo docker compose ps -q app)
if [[ -z $old_app ]] || grep -q 'ORBITAL_MONGO_HOST:' compose.yaml; then
  echo 'Se requiere el despliegue JSON anterior, con el servicio app en marcha.' >&2
  exit 1
fi
app_image=$(sudo docker inspect --format '{{.Config.Image}}' "$old_app")
old_image="orbital-wallet-rollback:$stamp"
sudo docker tag "$app_image" "$old_image"
project_name=$(sudo docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$old_app")
compose() { sudo docker compose --project-name "$project_name" "$@"; }
old_services=$(sudo docker compose --project-name "$project_name" config --services)
old_has_proxy=0
if grep -qx 'proxy' <<< "$old_services"; then old_has_proxy=1; fi

for file in "${files[@]}" .env; do
  if [[ -f $file ]]; then cp --parents -- "$file" "$backup"; fi
done
chmod 600 .env
cp .env "$backup/.env"
mongo_started=0
stopped=0
rollback() {
  local status=$?
  trap - ERR
  set +e
  if [[ $stopped == 1 ]]; then compose stop proxy app; fi
  if [[ $mongo_started == 1 ]]; then compose stop mongo; fi
  for file in "${files[@]}" .env; do
    if [[ -f $backup/$file ]]; then
      cp -- "$backup/$file" "$file"
    else
      rm -f -- "$file"
    fi
  done
  sudo docker tag "$old_image" "$app_image"
  if [[ $stopped == 1 ]]; then
    local -a old_web_services=(app)
    if [[ $old_has_proxy == 1 ]]; then old_web_services+=(proxy); fi
    if ! compose up -d --no-build --wait --wait-timeout 90 "${old_web_services[@]}"; then
      echo "Falló el reinicio de la versión anterior. Respaldo: $backup" >&2
    fi
  fi
  echo "Falló la migración. Respaldo local: $backup" >&2
  exit "$status"
}
trap rollback ERR

for file in "${files[@]}"; do
  mode=$(stat -c '%a' "$stage/$file")
  install -D -m "$mode" "$stage/$file" "$file"
done
{
  printf '\nORBITAL_MONGO_VOLUME=%s_mongo_%s\n' "$project_name" "$stamp"
  printf 'ORBITAL_MONGO_PASSWORD=%s\n' "$(openssl rand -hex 32)"
  printf 'ORBITAL_MONGO_ROOT_PASSWORD=%s\n' "$(openssl rand -hex 32)"
} >> .env

key_count=$(grep -c '^ORBITAL_TOTP_ENCRYPTION_KEY=' .env || true)
if (( key_count > 1 )); then
  echo 'Hay varias entradas ORBITAL_TOTP_ENCRYPTION_KEY en .env; resolvelas antes de migrar.' >&2
  exit 1
fi
totp_key=$(sed -n 's/^ORBITAL_TOTP_ENCRYPTION_KEY=//p' .env)
if [[ -z $totp_key ]]; then
  sed -i '/^ORBITAL_TOTP_ENCRYPTION_KEY=/d' .env
  printf 'ORBITAL_TOTP_ENCRYPTION_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
elif [[ ! $totp_key =~ ^[[:xdigit:]]{64}$ ]]; then
  echo 'ORBITAL_TOTP_ENCRYPTION_KEY debe contener exactamente 64 caracteres hexadecimales.' >&2
  exit 1
fi

compose config --quiet
mongo_started=1
compose up -d --wait --wait-timeout 150 mongo
compose build app

stopped=1
compose stop proxy app
sudo docker run --rm --network none --volumes-from "$old_app:ro" --user 0 "$old_image" \
  tar -C /app -czf - data public/document-assets > "$backup/orbital-volumes.tar.gz"
tar -tzf "$backup/orbital-volumes.tar.gz" > "$backup/contents.txt"
test -s "$backup/contents.txt"
compose run --rm --no-deps app node scripts/migrate-mongo.mjs
compose up -d --no-build --wait --wait-timeout 120 app
compose up -d --no-build --wait --wait-timeout 60 proxy

trap - ERR
compose ps
echo "Migración operativa. Respaldo anterior al cambio: $backup"
