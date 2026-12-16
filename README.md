# Asesor OLO ePRAC

Asesor de **cambios** y de **pruebas funcionales y técnicas** del WMS eFlow, con la
**documentación oficial ePRAC** y el **conocimiento abstracto** como fuentes propias.
La **base de conocimiento** del BPA (tablas, pantallas, procesos, reglas, AppOLO) se
consulta por API: el BPA sigue siendo su dueño.

```
 Navegador (web/, React + Vite)
   │  supabase-js con la llave anon + sesión del usuario
   ▼
 Supabase «Asesor_OLO_ePRAC»
   ├─ Postgres: roles, permisos, matriz rol×permiso, perfiles, auditoría,
   │            documentación ePRAC, conocimiento abstracto, consultas,
   │            costos de IA (ia_uso / ia_config / ia_modelos), jobs, pg_cron
   ├─ Edge Functions: asesor · asesor-abstracto · asesor-voz · conocimiento · api
   │        └─► OpenAI (Responses y Realtime)
   │        └─► API de conocimiento del BPA (api-conocimiento, x-api-key)
   └─ Storage privado: eprac-docs, asesor-abstracto
        ▲
        │ service role
 worker/ en un equipo de la red de OLO (tarea de Windows cada 5 min)
   ├─ despachador.js — corre los jobs «equipo» y relanza el puente
   ├─ puente.js      — consultas EN VIVO a SQL Server para el asesor de pruebas
   └─ ingestar.mjs   — procesa la documentación ePRAC cargada
```

## Estructura del sistema

| Módulo | Qué hace | Permisos |
|---|---|---|
| Login | correo + contraseña; cuentas nuevas quedan **pendientes** salvo que el correo esté invitado | — |
| Asesor | chat de cambios y de pruebas, voz, adjuntos | `asesor.cambios`, `asesor.pruebas`, `asesor.voz`, `asesor.conversaciones.*` |
| Documentación oficial ePRAC | carga, solicitudes, desarrollos, interfaces y Excel | `eprac.ver/cargar/editar/eliminar` |
| Base de conocimiento | lo del BPA (por API) + lo propio | `conocimiento.ver` |
| Conocimiento abstracto | correos, chats, capturas, notas | `abstracto.ver/cargar/eliminar` |
| Monitor › Costos de IA | gasto por día, función, modelo y usuario; topes y precios | `costos.ver/configurar` |
| Monitor › Jobs | despachador, puente, jobs de la nube, historial | `jobs.ver/ejecutar/configurar` |
| Administración | usuarios, invitaciones, auditoría, **matriz de permisos** (roles en columnas, permisos en filas) | `usuarios.*`, `roles.administrar` |

El rol `admin` tiene todos los permisos siempre. Toda la seguridad vive en la base
(RLS con `tiene_permiso()`); la web solo esconde lo que no se puede usar.

## Puesta en marcha

1. `.env` en la raíz (no se sube a git): credenciales de SQL Server, `openIA`,
   `claude_token` (Management API de Supabase), `BPA_API_URL` / `BPA_API_KEY`,
   `ASESOR_API_KEY` y, solo para la migración, `BPA_SUPABASE_URL` / `BPA_SERVICE_ROLE_KEY`.
2. `npm install` y `npm --prefix web install`
3. `node scripts/crear_proyecto.mjs --site <url pública de la web>` — crea el proyecto
   Supabase, aplica migraciones, secretos, auth y despliega las funciones. Llena `.env` y `web/.env`.
4. `node scripts/migrar_desde_bpa.mjs` — copia del BPA (solo lectura) la documentación
   ePRAC, el conocimiento abstracto y las consultas; los administradores del BPA quedan invitados.
5. Web: `npm run web` (desarrollo) o `npm run build` → `web/dist` (Render: sitio estático,
   raíz `web`, build `npm install && npm run build`, publicar `dist`, variables `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`).
6. En un equipo de la red de OLO: `worker\instalar_tarea.cmd` (despachador cada 5 min).

## Conexión con el BPA

- **Asesor → BPA**: `BPA_API_URL` (Edge Function `api-conocimiento` del BPA), acciones
  `buscar`, `documento`, `tabla`, `listar`, `resumen`, `catalogo`. Llave en el encabezado `x-api-key`.
- **BPA → Asesor**: Edge Function `api` de este proyecto (`x-api-key: ASESOR_API_KEY`),
  acciones `buscar`, `documento`, `solicitudes`, `solicitud`, `resumen`.
