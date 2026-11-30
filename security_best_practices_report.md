# Revisión defensiva de seguridad de Orbital Wallet

24 de noviembre de 2026 · Quinta revisión. Árbol de trabajo sobre `1c14760` y comprobaciones de producción de solo lectura. El foco fue la CSP, la identidad de respaldo de MongoDB y las credenciales de S3. El seguimiento de GitHub quedó fuera de este QA.

## Resumen ejecutivo

Se verificó la CSP de portada, rutas de la app y Studio. El editor HTML y las importaciones PDF y DOCX siguieron funcionando. MongoDB limitó el usuario del volcado al rol read sobre orbital_wallet. La restauración local recuperó 13 documentos sin errores. AWS mantiene bloqueada la migración de las dos claves IAM de S3. La exposición histórica de GitHub se conserva abajo como hallazgo de la revisión anterior.

## Alta

### 02 · Exposición de archivos históricos en GitHub (revisión anterior)

- **Evidencia.** `main` remoto apunta a `1c14760`. Los archivos operativos comprobados responden 404 en esa rama. Las comprobaciones HEAD sin autenticación devolvieron 200 para archivos históricos de casos, configuración, usuarios y las tres partes de un ZIP anterior. En la copia local del mismo commit, el JSON de casos contiene dos entradas. El índice del ZIP, inspeccionado a partir de partes locales verificadas contra sus identificadores Git, contiene siete JSON operativos y 126 archivos bajo directorios de adjuntos, incluidas posibles copias de compilación. Solo se revisaron metadatos e inventarios.
- **Impacto.** El contenido histórico de casos y adjuntos continúa descargable por referencia antigua. La aceptación del propietario se limita al histórico de usuarios. La disponibilidad pública del material restante es independiente de que la imagen y la rama vigentes estén limpias.
- **Corrección.** Identificar qué material requiere retiro, evaluar con Soporte de GitHub la purga de objetos antiguos cuando corresponda y volver a comprobar su disponibilidad pública. Mantener contadas y protegidas las copias previas. [Documentación de GitHub](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository)

## Media

### 06 · La credencial de adjuntos tiene vigencia indefinida

- **Evidencia.** `scripts/provision-s3.sh:39`–`:48` crea una clave IAM con lectura y escritura sobre `assets/`. `compose.yaml:12`–`:16` la entrega al contenedor. El archivo de entorno del host tiene modo 600. Los dos buckets bloquean acceso público y usan cifrado AES256. La identidad independiente del respaldo solo tiene `PutObject` en su prefijo.
- **Impacto.** Si se compromete la clave de adjuntos, el prefijo sigue accesible hasta revocarla. El versionado favorece la recuperación de sobrescrituras.
- **Corrección.** Usar credenciales temporales si el entorno admite una identidad apropiada. La política de control de servicios de AWS denegó la consulta de IAM Roles Anywhere. La revisión automática también bloqueó la creación persistente del ancla de confianza y de una CA privada por requerir autorización específica. En este QA se confirmó una clave activa para adjuntos y una para respaldos. Las dos siguen en uso.

## Correcciones y pruebas verificadas

| Control | Resultado |
|---|---|
| 01 · PDF.js | Studio sirve 6.5.438 y el worker de la misma versión. Chromium importó un PDF sintético de dos páginas y exportó el texto a HTML dentro de un iframe con el sandbox de Studio. [Aviso de Mozilla](https://github.com/mozilla/pdf.js/security/advisories/GHSA-wgrm-67xf-hhpq) |
| 02 · Artefactos actuales | La nueva rama y el contexto de Docker excluyen datos operativos. Un contenedor efímero, sin los volúmenes ni red, confirmó que la imagen activa no contiene datos de los directorios comprobados. Véase la exposición histórica en el hallazgo 02. |
| 03 · Recuperación | Temporizador diario activo, tres copias privadas y cifradas, retención de 30 días y restauración aislada del último objeto con SHA-256 y AES256 verificados, 13 documentos y cero errores. Versionado del bucket de adjuntos activo. Lightsail muestra snapshots automáticos habilitados, con el primero todavía pendiente. |
| 04 · Límite de login | Caddy sobrescribe la cabecera de IP en `Caddyfile:12`–`:14`. El resolver acepta la dirección solo desde el proxy configurado en `compose.yaml:17` y cae a la IP del socket cuando falla la verificación. Se comprobó la resolución para dos clientes, el rechazo de cabeceras inválidas y el caso sin DNS en `tests/security.test.mjs:14`–`:33`. El límite por cuenta sigue activo. |
| 10 · Alerta de respaldo | EventBridge apunta al monitor activo cada 30 minutos. CloudWatch muestra OK, trata la falta de datos como incumplimiento y apunta a SNS con correo confirmado. Seis casos sintéticos probaron copia reciente, atrasada, ausente, inválida, paginación y error de S3. El monitor comprueba antigüedad y metadatos. |
| 05 · Firewall SSH | El puerto 22 se limitó a la IPv4 administrativa verificada y al alias `lightsail-connect`. Una conexión SSH nueva autenticó correctamente por la regla restringida. Se comprobó por AWS que no hay acceso directo por IPv6. La consola figura habilitada. |
| 08 · Lectura de adjuntos | `vite.config.js:800`–`:809` exige cambiar la contraseña temporal antes de acceder a documentos y API protegidas. En `:945`–`:959` se separan lectura autenticada de capturas y carga con permiso Pay. La matriz de lectura y carga se verificó con cuentas y archivos ficticios en desarrollo y preview. Las dos rutas devolvieron 401 sin sesión en producción. |
| 09 · DOCX | Mammoth 1.13.0 y DOMPurify 3.4.17 están fijados con SRI, `public/orbital-studio.html:440`–`:441`. Studio convierte con acceso externo desactivado y sanitiza el HTML en `:156`–`:173`. Chromium importó en producción un DOCX ficticio con selección temprana y bibliotecas retrasadas. El HTML exportado conservó texto, tabla e imagen. |
| 07 · CSP de portada y Studio | La vista previa aplica CSP a la portada, las rutas de la app y Studio mediante hashes del HTML servido y del script del editor, `server/content-security-policy.js`. Los scripts en línea se limitan a los hashes autorizados. Chromium verificó la portada, el editor HTML integrado y la importación y exportación de PDF y DOCX en producción. |
| 11 · Identidad MongoDB del respaldo | El timer usa `orbital_backup` con rol `read` de `orbital_wallet` y un archivo de configuración propiedad de root con modo 600. La consulta de roles confirmó una sola asignación. El último respaldo volvió a restaurarse con 13 documentos sin errores, `scripts/mongo-backup/backup.sh:15`–`:18`. |
| Acceso en producción | HTTPS y salud con HTTP 200. La API de configuración devuelve 401 sin sesión. Se comprobó lectura de MongoDB y de dos muestras de S3 mediante enlaces firmados. MongoDB no publica su puerto. |
| Controles locales | Siete pruebas de seguridad con fixtures aprobadas. `npm audit` devolvió cero avisos en el árbol consultado, incluidas las dependencias de desarrollo. Los scripts cargados por CDN quedan fuera del alcance de npm. |

Este QA usó operaciones de lectura, fixtures de autorización, archivos ficticios en Chromium y una restauración local aislada. Las cabeceras HTTPS confirmaron políticas activas en portada, index, ruta administrativa y Studio. Se comprobaron lecturas de datos existentes mediante la app. La entrega de alertas se comprobó hasta la suscripción confirmada y el estado de CloudWatch, sin forzar un fallo real ni enviar un correo de prueba.
