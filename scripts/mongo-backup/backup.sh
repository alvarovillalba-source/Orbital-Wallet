#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

cd /home/ubuntu/orbital-wallet
state_dir=${STATE_DIRECTORY:-/var/lib/orbital-mongo-backup}
work=$(mktemp -d "$state_dir/dump.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
archive="$work/orbital-wallet.archive.gz"
stamp=$(date -u +%Y-%m-%dT%H%M%SZ)
key="mongodb/orbital_wallet/${stamp:0:10}/$stamp-${work##*.}.archive.gz"

docker compose exec -T mongo mongodump --config /dev/stdin --host 127.0.0.1 \
  --authenticationDatabase orbital_wallet --username orbital_backup \
  --db orbital_wallet --archive --gzip --numParallelCollections 1 \
  < /etc/orbital-backup/mongo.yaml > "$archive"
test -s "$archive"
gzip -t "$archive"

# Use the installed S3 SDK in a separate container, even if the app is stopped.
docker run --rm -i --pull=never --read-only --cap-drop ALL --security-opt no-new-privileges \
  --memory 192m --cpus 0.5 --user 0 --env-file /etc/orbital-backup/s3.env \
  --env "ORBITAL_BACKUP_KEY=$key" \
  --mount "type=bind,src=$archive,dst=/backup.archive.gz,readonly" \
  --entrypoint node orbital-wallet-app:latest --input-type=module - \
  < /usr/local/lib/orbital-mongo-backup/upload.mjs
