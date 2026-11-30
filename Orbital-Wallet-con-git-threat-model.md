## Executive summary

Orbital Wallet protege casos, documentos internos y credenciales detrás de una aplicación pública. La exposición histórica en GitHub quedó como hallazgo de la revisión anterior y está fuera de este QA. La imagen activa está limpia, el lector PDF corregido pasó el QA y MongoDB ya tiene recuperación verificada. Studio ahora usa una versión corregida de Mammoth y sanitiza el HTML convertido. Portada y Studio tienen CSP con hashes de scripts. El volcado usa una identidad MongoDB de solo lectura. Las claves IAM de adjuntos y respaldo siguen siendo permanentes por la restricción de AWS sobre IAM Roles Anywhere. Las pruebas de seguridad vuelven a cubrir la política de adjuntos y el límite de login. Se repitieron las pruebas de CSP y restauración y se verificaron las dos claves IAM activas. El límite por cliente detrás de Caddy y la alerta de respaldos ya tienen controles verificados.

## Scope and assumptions

- Quinta revisión del árbol de trabajo sobre `1c14760`, Lightsail, MongoDB y S3. El foco fue la CSP de portada y Studio, la identidad de respaldo de MongoDB y las claves IAM de S3. Se conservó la evidencia previa sobre GitHub. Se cubrieron los flujos de usuario, administración, importación, publicación, compilación, respaldo y restauración.
- El propietario confirmó dos reglas. Todo usuario autenticado puede consultar documentos de Wallet y capturas de Pay. Quien tiene contraseña temporal debe cambiarla primero. La autorización de escritura es independiente.
- El propietario acepta que el histórico de usuarios quede en commits anteriores. Esa aceptación no se extiende a otros datos operativos. La revisión trató casos y archivos como internos. Queda por determinar si algún documento tiene requisitos adicionales de conservación o privacidad.
- La recuperación se comprobó mediante restauración local del volcado. Los tiempos objetivos de recuperación y pérdida tolerable siguen por definir. El alcance excluyó pruebas intrusivas, carga contra producción y restauración de una instancia Lightsail.

## System model

### Primary components

- **Aplicación.** React y Vite Preview con middleware Node detrás de Caddy. El código del navegador administra vistas y edición. Las comprobaciones de permisos están en Node. `Dockerfile:17`, `Caddyfile:12`, `vite.config.js:798`–`:849`.
- **Persistencia.** MongoDB guarda datasets de operación. El bucket de adjuntos guarda objetos privados y los volúmenes montados conservan material anterior. `server/data-store.js:22`–`:37`, `server/asset-store.js:50`–`:78`, `compose.yaml:22`–`:24`.
- **Recuperación.** Un timer systemd ejecuta el volcado lógico y lo entrega a un contenedor auxiliar que sube un objeto cifrado a un bucket separado. Lightsail administra snapshots diarios. EventBridge consulta S3 con `scripts/mongo-backup/monitor.py:12`–`:34` y CloudWatch integra la alarma con SNS. `scripts/mongo-backup/orbital-mongo-backup.timer:5`–`:6`, `scripts/mongo-backup/backup.sh:15`–`:31`, `scripts/mongo-backup/upload.mjs:22`–`:34` y estado de AWS.
- **Build y desarrollo.** GitHub y el lockfile abastecen el build. Docker limita los archivos de entrada y los datos ficticios de QA se generan en directorios locales aislados. `.dockerignore:1`–`:24`, `Dockerfile:5`–`:9`, `tests/security.test.mjs:39`–`:64`.

### Data flows and trust boundaries

- **Navegador → Caddy → Node.** HTTPS en el borde y HTTP por la red Docker. Credenciales, cookies, permisos y cuerpos de solicitudes. Caddy sobrescribe la IP que envía al servidor. El login valida que el socket corresponda al proxy configurado antes de usarla. `Caddyfile:12`–`:14`, `server/client-ip.js:19`–`:34`. Hay validación de sesión, comprobación de origen cuando está presente, límites de cuerpos y una cookie HttpOnly y SameSite Strict. `Caddyfile:1`–`:12`, `vite.config.js:49`–`:55`, `:761`–`:848`.
- **Node → MongoDB.** Identidad de aplicación en una red Docker interna. Cruzan registros, hashes y configuraciones. Se aplican revisiones en escrituras. `compose.yaml:8`–`:19`, `:32`–`:45`, `:78`–`:80`, `server/data-store.js:114`–`:136`.
- **Node y navegador → S3 de adjuntos.** SDK autenticado y HTTPS. Los enlaces firmados se limitan a un objeto y duran cinco minutos. El bucket está cifrado, versionado y con acceso público bloqueado. `server/asset-store.js:87`–`:106` y estado de AWS.
- **Fuentes externas → importador → Studio o visor.** Validación de red y sanitización para URLs y HTML de publicación. El editor procesa PDF y DOCX en el navegador, sanitiza el HTML del DOCX y el panel lo encierra en un iframe de origen opaco. Existe también una ruta directa pública. `server/security.js:7`–`:79`, `public/orbital-studio.html:149`–`:198`, `:437`, `src/AdminStudioPage.jsx:124`–`:133`.
- **MongoDB → respaldo → S3 privado → restauración.** BSON comprimido por el usuario de solo lectura de MongoDB para `orbital_wallet`. S3 recibe por TLS, valida SHA-256 y usa AES256. El escritor IAM se limita a nuevas copias del prefijo. El lector autorizado para recuperación es independiente. `scripts/mongo-backup/backup.sh:15`–`:31`, `scripts/mongo-backup/upload.mjs:16`–`:34` y políticas AWS.
- **Operador → GitHub, AWS y host.** SSH con clave y CLI de AWS administran el despliegue. El firewall limita SSH a la IPv4 administrativa y al acceso de consola. Los archivos actuales quedan fuera de la imagen y de `main`. Los objetos históricos de GitHub son otra vía pública observada. `Dockerfile:5`–`:9`, `.dockerignore:1`–`:24` y consultas de GitHub y Lightsail.

#### Diagram

```mermaid
flowchart LR
  B["Navegador"] -->|HTTPS| C["Caddy"]
  C -->|HTTP interno| A["App Node"]
  A -->|Red privada| M["MongoDB"]
  A -->|SDK autenticado| S["S3 adjuntos"]
  B -->|Enlace firmado| S
  B -->|Editor aislado| F["Studio"]
  A -->|HTTPS| E["Fuentes externas"]
  G["GitHub"] -->|Build| A
  M -->|Volcado| J["Servicio de respaldo"]
  J -->|HTTPS y checksum| R["S3 respaldos"]
  R -->|Restauracion aislada| T["MongoDB local"]
  R -->|Metadatos| W["Monitor de respaldos"]
  W -->|Metrica y alarma| N["CloudWatch y SNS"]
```

## Assets and security objectives

| Activo | Por qué importa | Objetivo |
|---|---|---|
| Sesiones, hashes y llaves | Acceso a la aplicación, al host o a archivos | C/I |
| Casos, documentos y reportes | Información interna y trazabilidad | C/I/A |
| Imágenes y objetos firmados | Evidencia operativa, acotada por objeto | C/I/A |
| Respaldos y snapshots | Recuperación ante pérdida o corrupción | C/I/A |
| Historial Git y capas de build | Código y riesgo de republicar datos | C/I |

## Attacker model

### Capabilities

Visitante sin sesión que puede consultar rutas públicas o GitHub, cuenta con permiso limitado o temporal, proveedor de documentos no confiables y tercero que obtenga una clave o copia. También se consideran errores operativos y fallos del host.

### Non-capabilities

No se presupone acceso inicial a IAM, al host, a claves de servicio, a la red interna ni a sesiones ajenas. Leer adjuntos compartidos después de cumplir los requisitos de inicio de sesión forma parte de la funcionalidad autorizada.

## Entry points and attack surfaces

| Superficie | Cómo se alcanza | Límite | Notas | Evidencia |
|---|---|---|---|---|
| Login y rutas de gestión | HTTPS | Navegador a Node | Sesión, roles, confirmación y límites | `vite.config.js:829`–`:848`, `:1648`–`:1686` |
| Lectura de documentos y capturas | Rutas de archivos y API | Identidad a S3 | Sesión y cambio de contraseña para lectura. El permiso de carga de Pay se evalúa por separado. | `vite.config.js:798`–`:813`, `:936`–`:949` |
| Editor, PDF, DOCX y URL | Archivos, HTML y fuentes externas | Entrada no confiable a navegador y servidor | Iframe, parsers y CSP específica de guías | `public/orbital-studio.html:149`–`:198`, `:437`, `server/security.js:79` |
| Git e imagen | Repositorio público y build del host | Desarrollo a producción | Rama limpia, objetos antiguos accesibles | `.dockerignore:1`–`:24`, `Dockerfile:5`–`:9` |
| SSH y acceso a S3 | Firewall y credenciales | Operación a host y almacenamiento | SSH por clave, alcance IAM definido | `scripts/provision-s3.sh:39`–`:48`, consultas AWS |
| Backup y recuperación | Timer, escritura en S3 y recuperación autorizada | Producción a almacenamiento y entorno aislado | SHA-256, cifrado y retención | `scripts/mongo-backup/` |

## Top abuse paths

1. **Lectura de material histórico.** Una referencia antigua de GitHub puede conservar documentos y casos que ya salieron de la rama principal.
2. **Contenido externo en el editor.** Un archivo no confiable puede afectar un parser o el contexto de importación. El riesgo aumenta si el editor se usa desde su ruta directa.
3. **Regresión en la autorización.** Una nueva ruta de archivo podría omitir el requisito de cambiar la contraseña temporal. Las rutas actuales de Wallet y capturas se probaron con cuentas ficticias.
4. **Interrupción del inicio de sesión.** Un fallo de resolución del proxy devuelve el límite al socket. Clientes que comparten una dirección pública o actividad distribuida pueden afectar la disponibilidad.
5. **Abuso de identidad de servicio o administración.** El acceso a una clave permite acciones dentro de los permisos del host o del bucket.
6. **Pérdida de la capacidad de recuperación.** Una copia ausente o la falta de telemetría dispara la alerta. Una copia reciente pero no restaurable requiere una verificación independiente.
7. **Reenvío de un enlace firmado.** El receptor de una firma vigente obtiene acceso temporal al objeto correspondiente.

## Threat model table

| Threat ID | Threat source | Prerequisites | Threat action | Impact | Impacted assets | Existing controls (evidence) | Gaps | Recommended mitigations | Detection ideas | Likelihood | Impact severity | Priority |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| TM-001 | Documento externo o dependencia | Se importa un archivo en Studio | Afectar el parser o el contexto de edición | Alteración o exposición ligada a la sesión de edición | Studio y guías | PDF.js y Mammoth actualizados, SRI y sanitización DOCX, `public/orbital-studio.html:149`–`:198`, `:440`–`:441` | La ruta directa usa CSP y admite el origen de dependencias de Studio | Mantener hashes, integridad e inventario de dependencias | Alertas de parsers y monitoreo CSP | Baja a media, requiere procesar un archivo | Media según contexto | medium |
| TM-002 | Visitante de GitHub | Acceso público por referencia antigua | Leer datos históricos | Divulgación de casos y adjuntos | Git y archivos internos | `main` limpio e imagen sin datos, `.dockerignore:18` | GitHub todavía sirve archivos antiguos | Gestionar purga de material sensible con GitHub | Comprobaciones HEAD sin divulgar identificadores antiguos | Alta, comprobada sin sesión | Alta por amplitud del archivo | high |
| TM-003 | Falla o error operativo | Fallan copias o el almacenamiento | Degradar la capacidad de recuperación | Recuperación incompleta | MongoDB y adjuntos | Volcado restaurado, versionado y alarma por antigüedad o falta de telemetría, `scripts/mongo-backup/monitor.py:12`–`:34` | Antigüedad no prueba restaurabilidad y primer snapshot pendiente | Mantener ejercicios de restauración y revisar notificaciones | Alarma confirmada y estado del timer | Baja a media, hay tres copias disponibles y una restauración reciente verificada | Alta si se pierden copias útiles | medium |
| TM-004 | Visitante de la API o falla de DNS | Acceso al login o pérdida de resolución del proxy | Agotar límites de cuenta o dirección | Interrupción temporal de autenticación | Disponibilidad | IP por cliente desde Caddy y límites por cuenta, `server/client-ip.js:19`–`:34`, `vite.config.js:1655`–`:1688` | La resolución fallida hace que se use la IP del socket | Observar la tasa de 429 y fallas del resolver | Métricas de disponibilidad por intervalo | Baja a media, el límite global original quedó mitigado | Media por recuperación temporal | medium |
| TM-005 | Tercero con clave | Acceso a clave SSH o IAM | Usar permisos del host o S3 | Lectura o cambios según el alcance | Host, adjuntos y respaldo | Firewall SSH limitado a IPv4 administrativa y consola. IAM acotado, `scripts/provision-s3.sh:42`–`:43` | Claves AWS de duración indefinida | Migrar a credenciales temporales cuando AWS habilite una identidad de carga compatible | Eventos SSH y accesos S3 inesperados | Baja a media, requiere credencial y origen permitido para SSH | Alta si compromete el host | medium |
| TM-006 | Receptor de una firma | Recibe una URL vigente | Leer el objeto firmado | Divulgación temporal individual | Adjunto | Firma de 300 s, `server/asset-store.js:106` | Enlace transportable durante su vigencia | Evitar registrar firmas y revisar requisitos de documentos sensibles | Accesos anómalos sin registrar la firma | Baja, requiere recibir el enlace | Media por objeto | low |
| TM-007 | Usuario con contraseña temporal | Regresión en una ruta de lectura | Consultar un adjunto antes de cumplir la política | Acceso anticipado | Documentos y capturas | Bloqueo central en `vite.config.js:800`–`:806` y matriz en `tests/security.test.mjs:130`–`:137`, `:190`–`:198` | Las nuevas rutas deben aplicar la misma regla | Mantener regresiones de lectura y escritura separadas | Pruebas por estado de sesión | Baja, las rutas comprobadas están cubiertas | Media por acceso a datos internos | low |

## Criticality calibration

- **Critical.** Control no autorizado del host o acceso remoto amplio a la base activa.
- **High.** Divulgación pública comprobada de adjuntos internos o pérdida de datos sin respaldos recuperables.
- **Medium.** Bloqueo temporal del login o acceso anticipado a documentos con una sesión temporal.
- **Low.** Reenvío aislado de un enlace de corta duración o falta de visibilidad sobre una operación que ya tiene controles compensatorios.

## Focus paths for security review

| Ruta | Motivo | Amenazas |
|---|---|---|
| `public/orbital-studio.html`, `src/AdminStudioPage.jsx` | Aislamiento, dependencias y mensajes de Studio | TM-001 |
| `.dockerignore`, `Dockerfile`, historial Git | Protección del contexto de build y copias históricas | TM-002 |
| `scripts/mongo-backup/`, `compose.yaml` | Privilegios, programación y restauración | TM-003, TM-005 |
| `Caddyfile`, `vite.config.js` | Autorización, sesiones, cabeceras y límites | TM-001, TM-004, TM-007 |
| `server/asset-store.js`, `scripts/provision-s3.sh` | Permisos IAM y enlaces de adjuntos | TM-005, TM-006 |

## Notes on use

Se revisaron autenticación, archivos, consola, importaciones, despliegue, respaldo y restauración. Se contrastaron las fronteras de ejecución con el código y AWS. La matriz de autorización usó cuentas ficticias y el QA de Studio usó documentos sintéticos en producción. La restauración del último respaldo se repitió localmente y la alarma se comprobó sin forzar un fallo operativo. El rol de MongoDB se verificó por consulta administrativa. AWS volvió a denegar Roles Anywhere por política de organización. Los escenarios simulados del monitor y las comprobaciones de GitHub corresponden a revisiones anteriores.
