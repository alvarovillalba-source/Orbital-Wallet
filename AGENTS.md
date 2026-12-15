# Reglas de cambio para Orbital Wallet

## Mantener el alcance

- Antes de editar, identifica el flujo, la pantalla, la API y el almacenamiento que pertenecen a la solicitud.
- Mantén cada cambio dentro de esa funcionalidad. No combines mejoras no relacionadas con la tarea actual.
- No cambies autenticación, navegación, roles, permisos, duración de sesión ni rutas como efecto colateral de un cambio administrativo o visual.
- Si una modificación necesita tocar otra área, explica primero el vínculo en el resumen del cambio y conserva la interfaz existente cuando sea posible.
- Revisa `git status` y el diff antes de editar. No sobrescribas ni reviertas trabajo previo que no pertenezca a la solicitud.

## Una fuente de verdad por funcionalidad

- Define cada regla de negocio en un solo módulo compartido y consúmela desde las pantallas y la API que la necesiten.
- Evita duplicar listas, validaciones, nombres de rutas, claves de almacenamiento o reglas de permisos en componentes distintos.
- Los datos del usuario y las respuestas de API deben tener una forma explícita y estable. Normaliza en el límite de entrada, no de manera distinta en cada pantalla.
- Los cambios de una entidad deben actualizar su contrato de lectura, escritura y presentación en la misma tarea.

## Límites entre áreas

- Mantén `App.jsx` como ensamblador de rutas y componentes. La lógica de una funcionalidad nueva o modificada debe residir en módulos de esa área, no crecer como una sección incidental de `App.jsx`.
- Mantén estilos cerca de su componente o bajo un prefijo de funcionalidad. Evita selectores globales que alteren pantallas no relacionadas.
- Mantén las rutas API y la lógica de servidor en módulos pequeños por dominio cuando se modifiquen; evita añadir lógica de negocio nueva a un bloque monolítico de configuración.
- Los cambios de autenticación deben ser explícitos y separados de cambios administrativos, de contenido o de diseño.

## Revisión de cada cambio

- Inspecciona el diff completo y confirma que cada archivo modificado contribuye directamente a la solicitud.
- Conserva el comportamiento existente fuera del flujo solicitado.
- Cuando la tarea pida verificación, ejecuta las comprobaciones disponibles y reporta sus resultados. No afirmes que una página o flujo fue verificado si no se comprobó.
- Resume qué áreas cambiaron y señala cualquier decisión que afecte un flujo distinto del solicitado.
