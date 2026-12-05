# Modelo de amenazas · Orbital Wallet

**Fecha:** 2 de diciembre de 2026

## Resumen ejecutivo

Orbital Wallet es una aplicación web accesible desde Internet para administración y operación de pagos, documentación y casos. El contexto confirmado incluye datos internos, de clientes y de transacciones. Las principales fronteras son navegador/proxy/aplicación, aplicación/MongoDB, aplicación/S3 y fuentes externas/editor de documentos. El código contiene controles relevantes de autenticación, autorización, CSP, validación SSRF, límites de tamaño y enlaces firmados. Las rutas públicas probadas en producción exigieron sesión para datos privados y salud devolvió OK. El foco de riesgo residual es la disponibilidad de login/importación y la protección de credenciales de operadores. No se demostró un bypass de autenticación o autorización.

## Alcance y supuestos

- **En alcance:** cliente React, middleware Node/Vite, APIs, importación/publicación de documentos, MongoDB, S3, proxy y build según los archivos del repositorio.
- **Contexto confirmado:** exposición a Internet y manejo de datos internos, de clientes y transacciones.
- **Autenticación esperada:** usuario/contraseña y OTP para cuentas ya inscritas; correo y TOTP obligatorios durante onboarding. Roles de agente y administrador y permisos por módulo.
- **Despliegue:** se verificó el dominio de producción por navegador mediante GET de solo lectura. La topología de Caddy, app, MongoDB y AWS se infiere del Compose y no se inspeccionó directamente en infraestructura.
- **Fuera de alcance:** pruebas de penetración, datos productivos, consultas AWS/GitHub, configuración real del host, cuentas de terceros y revisión de cada dependencia transitiva.

## Modelo del sistema

### Componentes y fronteras de confianza

1. **Navegador → Caddy → Node/Vite.** Tráfico público HTTPS llega al dominio de producción. El proxy pasa la IP cliente en una cabecera que el servidor acepta solo del proxy configurado (`Caddyfile:1-14`, `server/client-ip.js`). Node aplica sesión, rol, permisos, controles de origen y límites de cuerpo (`vite.config.js:835-855`). En producción, portada y salud cargaron; las rutas de datos anónimas probadas devolvieron mensajes de autenticación/autorización.
2. **Node → MongoDB.** La aplicación usa credenciales MongoDB por entorno y red Docker interna. Persiste usuarios, sesiones históricas, configuración y casos (`compose.yaml:8-45`, `server/data-store.js:22-41, 96-137`).
3. **Node/navegador → S3 de adjuntos.** El servidor accede con SDK; el navegador recibe redirección a URL firmada por objeto, con vigencia de 300 segundos (`server/asset-store.js:16-25, 87-109`).
4. **Editor → importaciones externas.** Orbital Studio recibe documentos y URLs. El servidor valida HTTPS, IP pública en cada resolución/conexión y redirecciones; limita bytes descargados. HTML se sanitiza y los documentos publicados se sirven con CSP restrictiva (`server/security.js:8-79`, `vite.config.js:1630-1647`).
5. **Build → runtime.** El lockfile y dependencias alimentan una imagen Node; Compose inyecta secretos desde el entorno. La red `database` está marcada interna (`Dockerfile`, `compose.yaml:8-45, 77-81`).

```mermaid
flowchart LR
  U[Usuarios por navegador] -->|HTTPS| C[Caddy / proxy]
  C -->|HTTP interno + IP cliente| A[Aplicación Node / React]
  A -->|Credenciales de servicio| M[(MongoDB)]
  A -->|SDK| S[(S3 de adjuntos)]
  A -->|URL firmada temporal| U
  U -->|Archivos / URL| E[Orbital Studio]
  E -->|Importación validada| X[Fuentes externas]
  E -->|Contenido y publicación| A
  G[Git + dependencias] -->|Build| A
```

## Activos

| Activo | Objetivo de seguridad |
|---|---|
| Contraseñas, hashes, sesiones y clave TOTP | Confidencialidad; prevenir toma de cuentas. |
| Casos, datos de clientes y transacciones | Confidencialidad, integridad y trazabilidad. |
| Documentos, guías e imágenes | Confidencialidad e integridad; autorización por rol/módulo. |
| Credenciales de MongoDB y AWS | Limitar acceso a datos y objetos al mínimo necesario. |
| Disponibilidad de login, APIs y documentos | Mantener operación y soporte. |
| Fuentes de build y dependencias | Evitar introducir código malicioso al navegador o servidor. |

## Capacidades del atacante

**Considerado:** visitante sin cuenta que puede enviar solicitudes al sitio; usuario autenticado con permisos limitados; usuario que intenta abusar de importación; atacante que obtiene una credencial de usuario o un enlace firmado; dependencia/CDN no disponible o comprometida.

**No asumido:** control inicial del host, proxy, AWS, MongoDB, repositorio privado o una sesión válida de administrador. La divulgación de un archivo por un usuario autorizado no se considera fallo salvo que el archivo cruce los permisos definidos.

## Superficies de entrada

| Superficie | Amenazas principales | Controles evidenciados |
|---|---|---|
| Login, correo, OTP y sesión | Fuerza bruta, reutilización de OTP, robo/replay de sesión | Límites y bloqueos, OTP de un uso, cookie HttpOnly/SameSite y caducidad de 8 h (`vite.config.js:47-61, 260-303, 1848-1902`). |
| APIs de admin, agentes y casos | Escalada de rol, acceso a módulos/casos ajenos | Middleware de sesión y autorización por ruta, revalidación de contraseña en operaciones críticas (p. ej. `vite.config.js:1022-1048, 1133-1154`). |
| Importación desde URL | SSRF, redirección a red local, respuesta enorme | Validación DNS/IP en conexión y redirecciones; límite de lectura 50 MB (`server/security.js:31-77`). |
| Carga de imágenes/documentos | Archivo falso, carga sobredimensionada, contenido activo | Tipos y firma mágica para imágenes, límite 12 MB, sanitización y CSP (`vite.config.js:1041-1059`, `server/security.js:8-15, 79`). |
| Orbital Studio y CDN | Mensajes falsificados dentro del frame, cadena de suministro, indisponibilidad | Iframe sandbox, CSP, SRI en Mammoth/DOMPurify (`src/AdminStudioPage.jsx:124-134`, `public/orbital-studio.html:440-441`). |
| Proxy, build y secretos | Suplantación de IP, exposición de credenciales o datos en la imagen | Proxy explícito, redes separadas y secretos por entorno (`server/client-ip.js`, `compose.yaml`, `.dockerignore`). |

## Rutas de abuso priorizadas

| ID | Ruta y objetivo | Probabilidad | Impacto | Prioridad | Controles y recomendación |
|---|---|---:|---:|---|---|
| TM-01 | Visitante distribuye intentos contra login o fuerza bloqueos de cuentas legítimas para interrumpir acceso. | Media | Media | Media | Límites por cuenta/IP y bloqueos están implementados. Vigilar tasas de 429/423 y revisar que las políticas de bloqueo permitan recuperación operativa. |
| TM-02 | Usuario autenticado intenta acceder a datos de otro rol/módulo o cambia contenido fuera de su permiso. | Baja | Alta | Media | La autorización se realiza en las rutas API; mantener pruebas matriciales por agente/admin, módulo y ownership de caso para cada endpoint nuevo. |
| TM-03 | Atacante persuade a un operador para importar una URL manipulada que apunte a una IP privada o redirija a ella. | Baja | Alta | Baja | Resolución comprobada en cada conexión y redirección, solo HTTPS y bloqueo de IPs no públicas; suite SSRF aprobada. Revisar cambios al dispatcher y resolución DNS. |
| TM-04 | Una cuenta legítima publica/importa archivos grandes concurrentemente y degrada memoria/CPU del servidor. | Media | Media | Media | Límite de 50 MB en importación, 12 MB por imagen, 64 MB por petición y restricciones del proxy. Ajustar límites según concurrencia y medir memoria/tiempo de procesamiento. |
| TM-05 | CDN no disponible o cambia el contenido de una biblioteca de Studio. | Baja | Baja/Media | Baja | SRI para bibliotecas y CSP restringida; empaquetar localmente si la disponibilidad del editor es requisito crítico. |
| TM-06 | Robo de sesión de usuario permite operar hasta el vencimiento o revocación. | Baja | Alta | Media | TOTP, token aleatorio, cookie HttpOnly/SameSite, HTTPS y sesión de 8 h. Mantener Secure detrás de TLS, revocar ante cambios de contraseña, rol y permisos; limitar acceso al dispositivo. |
| TM-07 | Visitante anónimo abre la página independiente de Orbital Studio. | Alta | Baja | Baja | Se observó la herramienta al visitar el HTML público en producción; no se comprobó publicación ni acceso a datos. Cambio local restringe la página a admins con sesión y bloquea a agentes/cuentas incompletas. Falta desplegar y repetir la verificación en producción. |

## Calibración de criticidad

- **Alta:** lectura masiva de casos/datos de clientes, cambio de permisos o escritura no autorizada en registros.
- **Media:** indisponibilidad de login o APIs, acceso con una cuenta tomada, o interrupción del flujo de importación.
- **Baja:** fallo temporal de una biblioteca externa mientras el resto de la app funciona.
- Los niveles asumen una sola instancia de aplicación según Compose y controles descritos en el código. El impacto aumentaría si hubiera replicación, cargas mayores o requisitos regulatorios no reflejados aquí.

## Recomendaciones de foco

1. Mantener tests de autorización por rol, módulo, onboarding y revocación al evolucionar APIs.
2. Instrumentar intentos de acceso, límites de tasa, errores de importación, memoria y latencia; probar alertas fuera de este QA local.
3. Evaluar empaquetar Mammoth/DOMPurify localmente si Studio necesita operar durante cortes de CDN.
4. Confirmar en revisión de despliegue el alcance de IAM, acceso de MongoDB, reglas de firewall y disponibilidad de la clave TOTP; este QA no inspeccionó recursos activos.

## Validación y QA

El propietario confirmó ambos contextos: uso interno más datos de clientes/transacciones y exposición a Internet. En producción se observó la portada de login, `/api/health` con `status: ok`, respuestas sin contenido para `/api/config`, `/api/comunicados`, `/api/modulos`, `/api/portales` y `/api/pay/guias`, y `/admin/studio` redirigido al login administrativo. `/orbital-studio.html` está disponible sin sesión como editor independiente; no se intentó importar ni publicar. Se añadió un control local que requiere sesión administrativa completa. No se ingresaron credenciales ni OTP, y no se obtuvieron códigos HTTP/cabeceras a nivel de transporte. La corrección aún no está en producción.

En local, `npm run build` pasó, `npm run lint` finalizó con advertencias y `node tests/security.test.mjs` aprobó sus 7 pruebas en desarrollo/preview. Las pruebas usan fixtures y datos sintéticos; no representan una prueba de penetración.
