# QA de seguridad · Orbital Wallet

**Fecha:** 2 de diciembre de 2026
**Alcance:** revisión del código actual JavaScript/React y Node/Vite, más comprobaciones de solo lectura contra el sitio de producción. El propietario confirmó que la aplicación está expuesta a Internet y contiene datos internos, de clientes y transacciones. No se ejecutaron pruebas intrusivas, cambios de estado, flujos autenticados ni consultas AWS.

## Resumen

Producción respondió con estado saludable y las rutas de datos revisadas exigieron sesión. No encontré una vulnerabilidad crítica o alta demostrable en estas comprobaciones. `npm run build` completó correctamente; `npm run lint` terminó con advertencias existentes; las 7 pruebas locales de seguridad pasaron en desarrollo y preview. Actualicé fixtures para cubrir correo/2FA obligatorios y revocación de sesión al activar 2FA. Quedan riesgos operativos de disponibilidad asociados a dependencias cargadas desde CDN y al límite de tamaño de algunas importaciones.

## Producción: comprobaciones de solo lectura

El 2 de diciembre de 2026, en `https://ddhsgtasufr.duckdns.org/`:

- La portada de acceso cargó. `/api/health` devolvió `{"status":"ok"}`.
- Sin sesión, `/api/auth/session` informó que la sesión no está activa. `/api/config`, `/api/comunicados`, `/api/modulos`, `/api/portales` y `/api/pay/guias` respondieron con mensajes de autenticación o autorización; no se mostró contenido de configuración/casos.
- La ruta `/admin/studio` terminó en el acceso de `/admin`.
- `/orbital-studio.html` sí es accesible públicamente como editor independiente. La interfaz indica que prepara archivos en el navegador y que solo envía datos al servidor al importar URL o publicar. No se usó ninguno de esos controles; esto no prueba por sí solo la autorización de publicación.
- No se ingresaron credenciales, OTP ni datos de casos. No se validaron los códigos HTTP ni cabeceras de respuesta con un cliente de inspección HTTP; por eso los mensajes de API se reportan como contenido visible, no como códigos de estado.

## Hallazgos

### Bajo · SBP-001 · Dependencia de CDN para funciones de Orbital Studio

- **Ubicación:** `public/orbital-studio.html:440-441`; política en `server/content-security-policy.js:19-21, 35-44`.
- **Evidencia:** Mammoth y DOMPurify se cargan desde jsDelivr. Los scripts tienen SRI y `crossorigin="anonymous"`; CSP limita scripts y conexiones del Studio al CDN permitido.
- **Impacto:** caída o bloqueo del CDN interrumpe importación DOCX/sanitización en el editor. SRI reduce el riesgo de que contenido alterado en el CDN se ejecute, pero no evita indisponibilidad.
- **Recomendación:** si la continuidad de importación es crítica, empaquetar esas bibliotecas con la aplicación y mantenerlas actualizadas con el lockfile. Si CDN se mantiene, conservar SRI y monitorizar la carga.
- **Calibración:** riesgo de disponibilidad, no se reprodujo una ejecución arbitraria ni una omisión de SRI.

### Bajo · SBP-002 · Las importaciones admiten archivos de hasta 50 MB

- **Ubicación:** `server/security.js:68-77`; uso y validación en `vite.config.js:1640-1647`.
- **Evidencia:** la lectura limita el contenido a 50 MB incluso cuando falta `Content-Length`; la solicitud global admite hasta 64 MB y el importador sigue redirecciones con validación de destino.
- **Impacto:** varios usuarios autenticados podrían aumentar uso de memoria/CPU al procesar simultáneamente documentos grandes. La validación de tamaño y el límite de solicitudes reducen el abuso individual.
- **Recomendación:** ajustar el máximo al tamaño operativo real; para escalas mayores, transmitir a almacenamiento temporal y procesar fuera del proceso web. Añadir métricas de uso antes de reducirlo.
- **Calibración:** no se observó DoS; el riesgo requiere concurrencia y recursos limitados.

### Bajo · SBP-003 · Orbital Studio independiente se sirve sin sesión en producción

- **Evidencia:** durante la visita de producción, `https://ddhsgtasufr.duckdns.org/orbital-studio.html` mostró el editor sin iniciar sesión. No se intentó importar ni publicar, así que no se confirmó acceso anónimo a operaciones de servidor o datos.
- **Impacto:** cualquier visitante puede cargar la interfaz de edición independiente; el riesgo confirmado se limita a exposición de la herramienta. Las acciones privilegiadas no se probaron.
- **Corrección en el árbol local:** middleware de servidor ahora redirige usuarios anónimos a `/admin`, bloquea agentes y cuentas con onboarding incompleto, y sirve la página solo a administradores con sesión activa. Respuesta con `Cache-Control: private, no-store`.
- **Estado:** probado localmente en desarrollo y preview. Esta corrección **todavía no está desplegada**; la observación de producción anterior sigue vigente hasta publicar el cambio.

## Controles verificados en el código

- Sesiones aleatorias de 256 bits, cookie `HttpOnly`, `SameSite=Strict`, `Secure` bajo HTTPS, caducidad de 8 horas y revocación por cambio de credenciales/permisos (`vite.config.js:47-61`; activación OTP `:1749-1755`).
- TOTP cifrado con AES-256-GCM y clave externa obligatoria de 32 bytes; códigos de un solo uso por periodo (`vite.config.js:260-303`).
- Bloqueos y límites de intentos; el límite por IP confía la cabecera solo detrás del proxy configurado (`server/client-ip.js`, `vite.config.js:35-37, 1848-1855`).
- Validación de origen cuando existe `Origin`, límites de cuerpo y cabeceras defensivas (`vite.config.js:835-855`).
- Importación de URL con HTTPS, validación de IP pública en conexión y redirecciones, límite de tamaño, y sanitización del HTML (`server/security.js:8-77`).
- Adjuntos con nombres/espacios acotados, comprobación de firmas de imagen y URL S3 firmada de 300 segundos (`server/asset-store.js:28-36, 87-109`; `vite.config.js:1041-1059`).
- CSP con hashes de scripts, bloqueo de scripts inline por atributo, `object-src 'none'`, y sandbox para documentos servidos (`server/content-security-policy.js`; `server/security.js:79`).

## QA ejecutado

| Comprobación | Resultado |
|---|---|
| `npm run build` | Correcto; Vite muestra advertencia de chunk grande de ExcelJS. |
| `npm run lint` | Exit 0; reporta advertencias de dependencias de hooks y reglas de lint. |
| `node tests/security.test.mjs` | 7/7 aprobadas; incluye acceso anónimo redirigido, agente bloqueado y admin permitido en Orbital Studio, además de onboarding OTP, SSRF, sanitización y límites. |

La suite requiere abrir un puerto loopback local; se ejecutó con ese permiso. El navegador pudo abrir el sitio desplegado; la resolución DNS desde el shell local no estuvo disponible. No se hizo `npm audit` porque esta revisión no incluyó comprobación de feeds de vulnerabilidades.

## Fuera de este QA

Los informes anteriores del repositorio contienen verificaciones de AWS/GitHub de fechas previas. Esta revisión comprobó rutas web en producción, pero no volvió a validar objetos históricos ni la configuración externa de IAM, MongoDB, Caddy o Lightsail. No deben interpretarse como hallazgos confirmados para el estado actual sin una comprobación nueva.
