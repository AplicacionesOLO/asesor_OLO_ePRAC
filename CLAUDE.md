# Asesor OLO ePRAC — notas para Claude

- Idioma: español (código, comentarios, textos de la interfaz y mensajes).
- Separado del BPA (`C:\GitHub\Arquitectura_OLO`). Al BPA se llega **solo por API**
  (`supabase/functions/_shared/bpa.ts`, `worker/comun.js → bpa()`); nunca escribir en su base.
  `BPA_SUPABASE_URL` / `BPA_SERVICE_ROLE_KEY` existen solo para `scripts/migrar_desde_bpa.mjs` (lectura).
- Nativo de este proyecto: chats del asesor (cambios y pruebas), documentación oficial ePRAC,
  conocimiento abstracto. Del BPA: tablas, pantallas, AppOLO, procesos, reglas, contexto (`TIPOS_BPA`).
- Permisos: tabla `permisos` + matriz `rol_permisos`; en SQL `tiene_permiso('x.y')`, en Edge
  Functions `exigir(u, 'x.y')` (`_shared/contexto.ts`), en la web `useAuth().puede('x.y')`.
  Un permiso nuevo = fila en `permisos` (migración) + usarlo en RLS / función / vista.
- Costos de IA: toda llamada a OpenAI pasa por `_shared/ia.ts` (`puedeGastar` antes, `registrarUso` después).
- Jobs: tabla `jobs` (motor equipo | permanente | nube). Los de nube son funciones `job_*` que
  llama `jobs_tick()` cada 5 min con pg_cron; los de equipo, `worker/despachador.js` (lista blanca `JOBS`).
- Límite de Supabase: una Edge Function debe responder antes de 150 s; el asesor usa un presupuesto de 80 s.
- Secretos: solo en `.env` (gitignored) y en los secretos de Supabase. Nunca imprimirlos ni
  ponerlos en el código. La web solo usa la llave anon.
- Verificación: `npm --prefix web run lint`, `npm run build`; funciones: `npx -y deno check supabase/functions/<fn>/index.ts`.
- Despliegue de funciones: `node scripts/crear_proyecto.mjs --solo funciones`; migraciones nuevas: `--solo migraciones`.
