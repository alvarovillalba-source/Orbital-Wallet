#!/usr/bin/env bash
set -euo pipefail
umask 077

: "${AWS_PROFILE:?Elegí el perfil AWS de la cuenta de Orbital Wallet.}"
output=${1:?Indicá una ruta privada para el archivo de configuración nuevo.}
region=us-east-2
account=$(aws sts get-caller-identity --query Account --output text)
instance_ip=$(aws lightsail get-instance --region "$region" --instance-name Orbital-walletapp \
  --query 'instance.publicIpAddress' --output text)
if [[ $instance_ip != 13.184.147.195 ]]; then
  echo 'El perfil no corresponde a la instancia Orbital Wallet esperada.' >&2
  exit 1
fi
if [[ -e $output ]]; then
  echo 'La ruta de configuración ya existe. Elegí otra ruta.' >&2
  exit 1
fi

bucket="orbital-wallet-private-$account"
origin=https://ddhsgtasufr.duckdns.org
identity=orbital-wallet-s3-app

if ! aws s3api head-bucket --bucket "$bucket" --expected-bucket-owner "$account" --region "$region" 2>/dev/null; then
  aws s3api create-bucket --region "$region" --bucket "$bucket" \
    --create-bucket-configuration "LocationConstraint=$region" --object-ownership BucketOwnerEnforced >/dev/null
fi
s3() { aws s3api "$@" --region "$region" --bucket "$bucket" --expected-bucket-owner "$account"; }
s3 put-public-access-block --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
s3 put-bucket-ownership-controls --ownership-controls 'Rules=[{ObjectOwnership=BucketOwnerEnforced}]'
s3 put-bucket-encryption --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
s3 put-bucket-cors --cors-configuration \
  "{\"CORSRules\":[{\"AllowedOrigins\":[\"$origin\"],\"AllowedMethods\":[\"GET\",\"HEAD\"],\"ExposeHeaders\":[\"Content-Disposition\"],\"MaxAgeSeconds\":300}]}"
s3 put-bucket-policy --policy \
  "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Sid\":\"RequireTLS\",\"Effect\":\"Deny\",\"Principal\":\"*\",\"Action\":\"s3:*\",\"Resource\":[\"arn:aws:s3:::$bucket\",\"arn:aws:s3:::$bucket/*\"],\"Condition\":{\"Bool\":{\"aws:SecureTransport\":\"false\"}}}]}"

if ! aws iam get-user --user-name "$identity" >/dev/null 2>&1; then
  aws iam create-user --user-name "$identity" >/dev/null
fi
aws iam put-user-policy --user-name "$identity" --policy-name OrbitalPrivateAssets --policy-document \
  "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":\"s3:ListBucket\",\"Resource\":\"arn:aws:s3:::$bucket\"},{\"Effect\":\"Allow\",\"Action\":[\"s3:GetObject\",\"s3:PutObject\"],\"Resource\":\"arn:aws:s3:::$bucket/assets/*\"}]}"

temp=$(mktemp "${output}.XXXXXX")
trap 'rm -f "$temp"' EXIT
aws iam create-access-key --user-name "$identity" --query AccessKey --output json |
  python3 -c 'import json,sys; k=json.load(sys.stdin); print("AWS_ACCESS_KEY_ID="+k["AccessKeyId"]); print("AWS_SECRET_ACCESS_KEY="+k["SecretAccessKey"])' > "$temp"
printf 'AWS_REGION=%s\nORBITAL_S3_BUCKET=%s\n' "$region" "$bucket" >> "$temp"
mv -n -- "$temp" "$output"
s3 get-public-access-block --query 'PublicAccessBlockConfiguration'
echo "Bucket privado: $bucket"
