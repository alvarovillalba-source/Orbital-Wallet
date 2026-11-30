#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

stage=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
credentials=${1:?Indicá el archivo privado de configuración de S3.}
credentials=$(realpath -- "$credentials")
project=$(cd -- "${2:-$HOME/orbital-wallet}" && pwd)
cd "$project"

grep -Eq '^ORBITAL_S3_BUCKET=[a-z0-9.-]+$' "$credentials"
grep -Eq '^AWS_ACCESS_KEY_ID=[[:alnum:]]+$' "$credentials"
grep -Eq '^AWS_SECRET_ACCESS_KEY=[[:alnum:]/+=]+$' "$credentials"
if grep -Eq '^(ORBITAL_S3_BUCKET|AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|AWS_REGION)=' .env; then
  echo 'Ya existe configuración de S3 en el servidor.' >&2
  exit 1
fi

exec 9>"$project/.asset-deploy.lock"
flock -n 9
stamp=$(date -u +%Y%m%dT%H%M%SZ)
backup=$(mktemp -d "$HOME/orbital-assets-$stamp.XXXXXX")
files=(compose.yaml package.json package-lock.json vite.config.js server/asset-store.js src/PayGuidePage.jsx)
for file in "${files[@]}" .env; do
  if [[ -f $file ]]; then cp --parents -- "$file" "$backup"; fi
done
app=$(sudo docker compose ps -q app)
test -n "$app"
image=$(sudo docker inspect --format '{{.Config.Image}}' "$app")
rollback="orbital-wallet-assets-rollback:$stamp"
sudo docker tag "$image" "$rollback"
restarted=0
restore() {
  local status=$?
  trap - ERR
  set +e
  for file in "${files[@]}" .env; do
    if [[ -f $backup/$file ]]; then cp -- "$backup/$file" "$file"; else rm -f -- "$file"; fi
  done
  sudo docker tag "$rollback" "$image"
  if [[ $restarted == 1 ]]; then
    sudo docker compose up -d --no-build --wait --wait-timeout 90 app proxy
  fi
  echo "El despliegue falló. Copia de configuración en $backup." >&2
  exit "$status"
}
trap restore ERR

for file in "${files[@]}"; do
  install -D -m 644 "$stage/$file" "$file"
done
chmod 600 .env
printf '\n' >> .env
cat -- "$credentials" >> .env
sudo docker compose config --quiet
sudo docker compose build app

# Comprobá el acceso con las credenciales de la app antes de reemplazarla.
sudo docker compose run --rm -T --no-deps app node --input-type=module -e '
  import { HeadBucketCommand, S3Client } from "@aws-sdk/client-s3"
  await new S3Client({ region: process.env.AWS_REGION }).send(
    new HeadBucketCommand({ Bucket: process.env.ORBITAL_S3_BUCKET }),
  )
'
restarted=1
sudo docker compose up -d --no-build --wait --wait-timeout 90 app proxy
trap - ERR
echo "S3 activo. Copia de configuración previa en $backup."
