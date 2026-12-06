# Orbital Wallet

Aplicación interna construida con React y Vite para consultar y administrar contenido de Orbital Wallet y Orbital Pay. Incluye registro de casos, guías, comunicados, reportes y administración de usuarios.

## Requisitos

- Node.js compatible con Vite 8
- npm

## Desarrollo

```sh
npm install
npm run dev
```

El servidor de desarrollo sirve la interfaz y las rutas `/api/*` definidas en `vite.config.js`. Los datos editables se guardan en archivos de `data/`; los documentos y las imágenes se guardan en `data/pay-documents/` y `public/document-assets/`.

## Comprobaciones y vista previa

```sh
npm run lint
npm run build
npm run preview
```

La vista previa también conecta las rutas API para revisar localmente el build. En el despliegue Compose de una sola instancia, este mismo servidor entrega la compilación y las rutas API detrás del proxy HTTPS.

## Despliegue en un servidor

Docker Compose ejecuta la aplicación, Caddy y MongoDB. Caddy publica HTTPS. MongoDB se conecta por una red privada de Docker y guarda los datos en el volumen `orbital_mongo`. Los volúmenes `orbital_data` y `orbital_documents` guardan imágenes y documentos. Conservá el nombre del proyecto Compose y sus volúmenes entre actualizaciones.

Para una instalación nueva, copiá `.env.example` a `.env` y asigná el dominio y dos contraseñas independientes. Podés generar cada una con `openssl rand -hex 32`. Protegé el archivo con `chmod 600 .env`.

Para habilitar Google Authenticator, generá también `ORBITAL_TOTP_ENCRYPTION_KEY` con `openssl rand -hex 32` y guardala en `.env`. La clave cifra los secretos TOTP almacenados; conservá la misma clave en futuras actualizaciones y respaldos. Tras iniciar sesión por primera vez, cada usuario debe asociar un correo; en los siguientes accesos puede ingresar su usuario o ese correo en el campo «Usuario». OTP se configura en «Seguridad de la cuenta». Luego ejecutá:

```sh
docker compose up -d --wait mongo
docker compose build app
docker compose run --rm --no-deps app node scripts/migrate-mongo.mjs
docker compose up -d --wait
```

Para migrar una instancia existente que usa JSON, ejecutá `bash scripts/deploy-mongo.sh /ruta/al/proyecto` desde una copia separada que contenga los archivos nuevos. El script usa el mismo nombre de proyecto y prepara la imagen antes de detener los servicios públicos. Guarda una copia de los volúmenes, valida la importación y comprueba la salud de la aplicación antes de iniciar Caddy. Si falla el cambio inicial, intenta arrancar la versión anterior. Ejecutalo con los permisos Docker y sudo del usuario de despliegue.

Después de migrar, guardá respaldos de MongoDB y de los adjuntos. Una copia de los volúmenes de adjuntos por sí sola conserva los JSON anteriores a la migración y los archivos, pero no las actualizaciones guardadas en MongoDB. Para guardar un respaldo lógico de MongoDB:

```sh
umask 077
docker compose exec -T mongo sh -c 'mongodump --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --db orbital_wallet --gzip --archive' > orbital-mongo.archive.gz
```

Verificá que el comando termine correctamente antes de conservar el archivo como respaldo. Guardá las copias fuera del servidor y probá su restauración en un entorno separado. El endpoint `GET /api/health` comprueba que la aplicación puede conectarse a la base. Las sesiones activas siguen en memoria y se cierran al reiniciar la aplicación.

En Lightsail, el timer `orbital-mongo-backup.timer` genera un volcado diario a las 06:00 UTC. Usa `orbital_backup` con rol `read` en `orbital_wallet` y lee la contraseña de `/etc/orbital-backup/mongo.yaml`, un archivo de configuración de `mongodump` propiedad de root con permiso 600. Al recuperar una instancia desde un volcado lógico, recreá ese usuario con una contraseña nueva y actualizá el archivo antes de activar el timer. El monitor de AWS consulta el bucket cada 30 minutos. La alarma `OrbitalWallet-MongoBackupOverdue` notifica por SNS cuando falta una copia de las últimas 26 horas o cuando CloudWatch deja de recibir la métrica del monitor.

## Datos locales

Si ejecutás Vite sin `ORBITAL_MONGO_HOST`, la aplicación usa los archivos JSON locales para desarrollo. No publiques credenciales, copias de seguridad ni datos operativos en el repositorio.

## Controles de seguridad

Los archivos de `data/` no se sirven por HTTP. El servidor de desarrollo escucha en `127.0.0.1`; usar `--host` solo en una red de confianza. La configuración interna, los comunicados y los documentos requieren sesión; las API filtran el contenido según los proyectos del usuario.

El servidor sanitiza los documentos HTML al guardarlos y al leerlos, incluidos los anteriores. Conserva estilos integrados y bloquea scripts, formularios y contenido ejecutable. Los documentos se entregan con una política CSP restrictiva y sin caché compartida. Las importaciones HTTPS validan las direcciones públicas en cada conexión y redirección y limitan las descargas a 50 MiB.

La vista previa de producción también aplica una CSP a la portada, las rutas de la aplicación y Studio. Los scripts en línea autorizados se identifican por hash a partir del HTML que se sirve. El editor HTML integrado usa el hash del script que comparte con el servidor.

Las solicitudes tienen un límite de 64 MiB (8 KiB en autenticación); la carga de audios de llamadas admite MP3, WAV, M4A, AAC, OGG y FLAC de hasta 300 MB, y el proxy permite hasta 320 MB para esa solicitud. El login aplica límites temporales por cuenta y dirección del cliente, y un máximo de cuatro verificaciones simultáneas. Caddy sobrescribe `X-Orbital-Client-IP` con la dirección de su conexión entrante. La app acepta esa cabecera únicamente cuando la conexión proviene del proxy configurado mediante `ORBITAL_TRUSTED_PROXY_HOST`. Los cambios de contraseña renuevan la sesión actual y revocan las anteriores. Los restablecimientos revocan todas las sesiones del usuario.

Las grabaciones de llamadas se conservan durante tres meses desde la fecha de carga. La aplicación elimina automáticamente los archivos vencidos y sus registros al iniciar y luego una vez al día.

Para comprobar estos controles con datos ficticios en directorios temporales:

```sh
npm run test:security
npm audit
```

Las pruebas cubren desarrollo y vista previa de producción. El servidor publicado y la configuración efectiva de HTTPS deben verificarse después del despliegue.

## Archivos privados en Amazon S3

En producción, configurá `ORBITAL_S3_BUCKET`, `AWS_REGION`, `AWS_ACCESS_KEY_ID` y `AWS_SECRET_ACCESS_KEY` en el `.env` privado del servidor. Para la instancia de Orbital Wallet en Ohio, `scripts/provision-s3.sh` prepara el bucket con bloqueo de acceso público, cifrado, HTTPS y CORS limitado al dominio de la app. Crea una identidad de servicio con acceso de lectura y escritura al prefijo `assets/` de ese bucket y guarda las credenciales en el archivo privado indicado.

```sh
AWS_PROFILE=orbital-s3 bash scripts/provision-s3.sh /ruta/privada/orbital-s3.env
```

La aplicación guarda rutas estables en los registros. Tras autorizar una consulta, entrega enlaces firmados de cinco minutos para imágenes y descargas. Sirve el HTML integrado desde la aplicación para conservar el aislamiento del visor. Los archivos previos se pueden leer desde los volúmenes cuando la clave no existe en S3. Sin configuración de S3, el desarrollo local usa esos volúmenes o directorios.
