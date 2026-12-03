# Changelog - alexa-mcp

Bitácora cronológica de cambios significativos en este proyecto.

## Convención

- Mensajes en español, formato corto
- Solo eventos significativos (no rutinarios)
- Orden cronológico inverso: lo más reciente arriba
- Al cerrar trabajo importante: actualizar entrada y hacer commit

---

## 2026-12-03 — v1.3.0

### Listener OAuth opcional (claude.ai / ChatGPT)

- `src/oauth.js`: segundo listener HTTP en `OAUTH_PORT`, en el mismo proceso (una sola sesión de Amazon). Solo acepta JWT de un proveedor OIDC (`OAUTH_ISSUER`, `OAUTH_JWKS_URL`); nunca el bearer estático. Exige `typ: at+jwt`, `iss` exacto, `aud` de valor único igual a `OAUTH_RESOURCE`, `exp`, el scope `OAUTH_SCOPE` y que `sub` y `client_id`/`azp` estén en listas explícitas (`OAUTH_ALLOWED_SUBJECTS`, `OAUTH_ALLOWED_CLIENT_IDS`). Publica `/.well-known/oauth-protected-resource[/mcp]` (RFC 9728) y responde 401 con `resource_metadata`.
- Lista blanca de tools (`OAUTH_ALLOWED_TOOLS`): las demás no se registran, así que no aparecen en `tools/list` ni se pueden llamar. Una tool nueva queda fuera hasta que se añada.
- JWKS con caché propio: refresco en segundo plano cada 10 min, claves en caché hasta 24 h si la descarga falla, refresco forzado por `kid` desconocido (cooldown 30 s), caché negativo de 15 s y precarga al arrancar. 503 + `Retry-After` solo sin claves utilizables. Descarga por `node:https` con `autoSelectFamilyAttemptTimeout` de 2 s (contra los ETIMEDOUT sin IPv6).
- Ruta OAuth: cuerpo de 64 KiB como máximo, solo `application/json`, sin lotes JSON-RPC; timeouts propios del servidor. Auditoría en stderr (`oauth_tool_call`, `oauth_denied`, `oauth_tool_blocked`) sin tokens ni argumentos.
- Cerrado por defecto: configuración OAuth parcial o inválida impide arrancar. Sin variables `OAUTH_*`, todo sigue como en 1.2.0.
- `src/http-app.js`: el listener estático se extrajo sin cambios de comportamiento.
- Dependencia nueva: `jose`. El modo HTTP/OAuth requiere Node ≥ 20 (stdio sigue en ≥ 18).
- `test/oauth.test.mjs`: pruebas sin red de cada guarda (comprobadas quitando la guarda), del caché JWKS y de un servidor HTTP real.
- Diseño revisado por Codex antes de construir; implementación de Codex con revisión cruzada de Claude.

## 2026-12-02 — v1.2.0

### Modo remoto (HTTP) y Docker

- `src/http.js`: MCP por Streamable HTTP en `POST /mcp`, sin estado (un servidor MCP por petición y un solo `AlexaClient` compartido). Exige `Authorization: Bearer` con `MCP_ACCESS_TOKEN` de al menos 32 bytes aleatorios, compara en tiempo constante y rechaza peticiones con `Origin`. `GET /healthz` es una comprobación de vida.
- `src/server.js`: `createServer()` registra las 23 tools; `src/index.js` queda como entrada stdio de 5 líneas. Las tools no cambiaron al moverse.
- `Dockerfile` (node 24, usuario `node`, datos en `/data`, healthcheck) y `.dockerignore`.
- Este modo ya corría en producción desde una imagen construida a mano el 2026-11-09; ahora vive en el repo.

### `alexa_query_device` ya lee los sensores del Echo (PR #4)

- Los sensores integrados del Echo (temperatura, movimiento, luz) son componentes del dispositivo y `/api/phoenix/state` solo responde por ellos con `entityType: "ENTITY"`. Antes siempre fallaban con `TargetApplianceNotFoundException`. Ahora se consulta como `APPLIANCE` y lo que Amazon rechace se reintenta como `ENTITY`.
- Si el reintento falla, se conserva la respuesta de `APPLIANCE` en vez de perderla.

### Integración de los PRs #1–#4 y ajustes

- Las tools que borran o cambian cosas llevan anotaciones MCP (`destructiveHint`, `readOnlyHint`) para que el cliente distinga las de solo lectura de las destructivas.
- `summarizeDevices()` ya no truena si un dispositivo no tiene nombre.
- Las escrituras se confirman con una lectura nueva: `alexa-remote2` entrega algunos errores HTTP (4xx con JSON) como éxito, así que `alexa_delete_routine`, `alexa_delete_smarthome_device` y `alexa_set_device_enabled` solo reportan éxito si la lista ya refleja el cambio (4 lecturas, 2 s entre cada una; una lectura fallida cuenta como «sin confirmar», no como fallo).
- `alexa_delete_smarthome_device` no borra si algún grupo trae su lista de miembros en una forma desconocida (no es arreglo o trae miembros que no son texto): falla cerrado.
- `alexa_get_voice_history`: se piden los registros sin filtrar para que una página de 10 se reconozca como llena (antes la librería descartaba registros y la paginación se saltaba algunos). El ruido (`WAKE_WORD_ONLY` y frases que son solo la palabra de activación) se quita después. Tope de 600 peticiones por consulta, con aviso si se alcanza; lo ya leído se conserva. Límite conocido: la librería descarta los registros de dispositivos que ya no están en la cuenta, así que en ese caso una página llena puede verse incompleta.
- `init()` comparte una sola inicialización entre llamadas simultáneas (el resumen pedía dispositivos y grupos a la vez y se inicializaba dos veces).
- `test/query.test.mjs` y `test/safety.test.mjs`: pruebas sin red de todas estas guardas. `npm test` corre 5 archivos.
- `npm audit fix`: `cross-spawn` (crítica), `http-proxy-middleware` y `ws` (altas), todas dependencias indirectas del proxy de `npm run auth`. Quedan 3 bajas de `cookie` vía `alexa-cookie2` (upstream, sin fix).
- `package.json`: URLs del repo apuntan a `serversmx/alexa-mcp`.
- Son 23 tools en total.

### Nueva herramienta `alexa_get_voice_history` (solo lectura)

- Lista lo que se le dijo a cada Echo en una franja horaria diaria (por defecto de noche, 22–07) de los últimos N días: dispositivo, transcripción y respuesta de Alexa. Sirve para averiguar qué Echo disparó una acción inesperada.
- `alexa-client.js`: `getVoiceHistory()` envuelve `getCustomerHistoryRecords` de `alexa-remote2` y devuelve registros compactos (sin el blob `data`).
- `voice-history.js` (nuevo, sin red): ventanas por día con zona horaria y DST; como `alexa-remote2` devuelve una sola página (10 registros), una ventana llena se divide a la mitad y se vuelve a pedir.
- Verificado contra una cuenta real: 90 noches, 250 peticiones, 820 registros, ninguna ventana truncada.

### Nueva herramienta `alexa_delete_routine`

- Borra una rutina con `DELETE /api/behaviors/automations/{automationId}`. `alexa-remote2` solo trae listar y ejecutar rutinas. Ojo: la ruta `/api/behaviors/v2/automations/{id}` (la de listar) **no** sirve para borrar: responde 404 sin cuerpo incluso con GET.
- Seguro por diseño: exige `automationId` **y** el nombre exacto; si no coinciden, o la rutina no existe, no borra nada. Devuelve la definición borrada para poder recrearla en la app.
- `routines.js` (nuevo, sin red): `findRoutineToDelete()` y `describeRoutine()`, con `test/routines.test.mjs`. `alexa-client.js`: `deleteRoutine()` vuelve a leer la lista antes de borrar.
- Verificado contra una cuenta real: se borró una rutina existente (73 → 72 rutinas, solo desapareció esa).

### Nuevas herramientas de dispositivos domóticos: `alexa_list_smarthome_summary`, `alexa_set_device_enabled`, `alexa_delete_smarthome_device`

- `alexa_list_smarthome_summary` (solo lectura): nombre, `applianceId`, estado, categoría, fabricante y grupos de cada dispositivo. El listado completo pesa ~900k caracteres y no se puede leer en línea.
- `alexa_set_device_enabled`: activa o desactiva un dispositivo con `setEnablementForSmarthomeDevice` de `alexa-remote2` (`PUT /api/phoenix/v2/appliance/{id}/enablement`). **Verificado contra una cuenta real** (2026-10-19): al desactivar un enchufe, «turn off» sobre ese enchufe respondió «This device is disabled…» y la consulta de estado devolvió `TargetApplianceDisabledException`; al reactivarlo volvió a `ENABLED` con el mismo estado.
- `alexa_delete_smarthome_device`: borra la entrada con `DELETE /api/phoenix/appliance/{id}`. Se niega si algún grupo todavía lo lista. Los dispositivos de una skill vuelven a aparecer en el siguiente descubrimiento si no se quitan en la app del fabricante. **Verificado contra una cuenta real** (2026-10-19): se borraron dos entradas y la lista pasó de 42 a 40 sin que cambiara nada más.
- Seguro por diseño: exigen `applianceId` **y** el nombre exacto (hay nombres repetidos, p. ej. «Living Room», «Braava jet»); si no coinciden, no cambian nada.
- `devices.js` (nuevo, sin red): `findDeviceToChange()`, `groupsContaining()`, `assertNotInGroup()`, `summarizeDevices()`, con `test/devices.test.mjs`.
- Corregido antes de publicar: la comprobación de grupos no funcionaba con datos reales. `getSmarthomeGroups()` devuelve `{ applianceGroups: [...] }` y `groupsContaining()` solo aceptaba un array, así que `alexa_delete_smarthome_device` nunca se negaba a borrar un dispositivo que un grupo todavía listaba (solo lo cumplía el test). Ahora acepta el objeto y rechaza cualquier forma desconocida en vez de leerla como «sin grupos». Además reconoce los ID fusionados (`mergedApplianceIds`) y la forma `{"dsn":…,"deviceType":…}` con la que los grupos listan los Echo, de modo que `alexa_list_smarthome_summary` ya no muestra `groups: []` para un Echo que sí está en un grupo. **Verificado contra una cuenta real** (solo lectura): los 7 Echo/TV/AC de prueba salen con sus grupos y la comprobación se niega a borrar un Echo agrupado.

## 2026-11-09 — v1.1.2

### Dependencias al día y vulnerabilidades corregidas

- `alexa-remote2` 8.0.4 → 8.1.1, `@modelcontextprotocol/sdk` 1.29.0 → 1.32.2, `zod` 4.4.3 → 4.6.7. Los rangos mínimos de `package.json` suben para que una instalación nueva no traiga versiones vulnerables.
- `npm audit`: de 13 vulnerabilidades (1 crítica, 7 altas) a 3 bajas. Las que quedan son `cookie` vía `alexa-cookie2` (upstream); `npm audit fix --force` bajaría `alexa-remote2` a 1.0.3, así que no se aplica.
- `index.js`: la versión que reporta el server ahora se lee de `package.json` (estaba fija en `1.0.0`).
- Verificado en `personal` y `pa`: handshake MCP, 18 tools y `alexa_list_devices` OK; el refresco de token se persistió completo.

## 2026-09-22 — v1.1.1

### La sesión de Amazon ya no se cae a cada rato

- Causa: `init()` pasaba la cookie como texto; sin el objeto de registro, `alexa-remote2` no recupera `macDms` y **refrescaba el token contra Amazon en cada arranque**. El token nuevo nunca se guardaba, así que el siguiente arranque partía de uno ya rotado y pedía login.
- `alexa-client.js`: se entrega el registro completo (con `macDms`), así que mientras el token tenga menos de 24 h no hay llamada a Amazon. Los refrescos reales (nuevo `tokenDate`) sí se persisten.
- `_saveAuth()`: valida que el registro esté completo, escribe de forma atómica (`.tmp` + rename) y deja `auth.json.prev` como respaldo.
- `auth.js`: guarda el `amazonPage` real de la cuenta (antes fijo `amazon.com`, lo que rompía cuentas de otros dominios como `amazon.com.mx`).
- Verificado en la instancia `personal`: 5 arranques seguidos sin refresco y `auth.json` intacto.

## 2026-05-15 — v1.1.0

### Soporte multi-instancia

- Nueva env var `ALEXA_MCP_AUTH_DIR` permite que un solo clone del repo sirva varias cuentas de Alexa, cada una con su propio `auth.json`. Default sigue siendo `.auth-data/` del proyecto (compat hacia atrás).
- `auth.js`: añadido fallback que persiste la cookie aunque el registro post-auth de Amazon falle (cuentas con device-registration con quirks).

### Setup interno

- Migración a arquitectura "una codebase, múltiples instancias": cada cuenta usa su propio directorio bajo `~/.alexa-mcp/<instancia>/auth.json`. La copia separada que existía para la segunda cuenta quedó archivada.

## 2026-05-15 — v1.0.0

### Initial public release

- Repo publicado en <https://github.com/serversmx/alexa-mcp> (antes `RenatoAscencio/alexa-mcp`; GitHub redirige)
- Bump @modelcontextprotocol/sdk → 1.29.0, zod → 4.4.3 (deps actualizadas, vulnerabilidades altas/moderadas resueltas)
- README en inglés, LICENSE MIT

## 2026-05-11

### Bitácora iniciada

- Inicializado git + CHANGELOG.md en este proyecto
- Convención de versionado documentada
