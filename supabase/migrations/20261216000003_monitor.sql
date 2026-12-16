-- ═════════════════════════════════════════════════════════════════════════
-- Asesor OLO ePRAC · 3. MONITOR: costos de IA y jobs programados
--
--  · ia_modelos : precio por millón de tokens de cada modelo (editable)
--  · ia_config  : topes de gasto (mes completo y por usuario) y alerta
--  · ia_uso     : CADA llamada a la IA (asesor, abstracto, voz, ingesta) con
--                 tokens, costo calculado, usuario, función y duración
--  · jobs / job_runs : jobs programados. Dos motores:
--      - «equipo»: los corre worker/despachador.js en un equipo de la red OLO
--        (tarea de Windows cada 5 min): ePRAC, puente de datos…
--      - «nube»:   los corre pg_cron dentro de la base (limpiezas, cierres)
-- ═════════════════════════════════════════════════════════════════════════

-- ── Precios ──────────────────────────────────────────────────────────────
create table if not exists public.ia_modelos (
  modelo              text primary key,
  proveedor           text not null default 'OpenAI',
  tipo                text not null default 'texto' check (tipo in ('texto','voz','transcripcion')),
  entrada_usd_m       numeric(10,4) not null default 0,   -- US$ por millón de tokens de entrada
  entrada_cache_usd_m numeric(10,4) not null default 0,   -- entrada en caché
  salida_usd_m        numeric(10,4) not null default 0,
  audio_entrada_usd_m numeric(10,4) not null default 0,   -- modelos de voz
  audio_salida_usd_m  numeric(10,4) not null default 0,
  nota                text,
  updated_at          timestamptz not null default now()
);
insert into public.ia_modelos (modelo, tipo, entrada_usd_m, entrada_cache_usd_m, salida_usd_m, audio_entrada_usd_m, audio_salida_usd_m, nota) values
  ('gpt-5.5',               'texto', 5,    0.5,  30,   0,  0,  'Precio de lista OpenAI (dic-2026). Verificar en openai.com/api/pricing si cambia.'),
  ('gpt-5.6-sol',           'texto', 4,    0.4,  20,   0,  0,  'Precio promocional de lista; verificar.'),
  ('gpt-4.1',               'texto', 2,    0.5,  8,    0,  0,  null),
  ('gpt-4.1-mini',          'texto', 0.4,  0.1,  1.6,  0,  0,  null),
  ('gpt-realtime-mini',     'voz',   0.6,  0.06, 2.4,  10, 20, 'Texto y audio por separado; el audio en caché se cobra como entrada en caché.'),
  ('gpt-4o-mini-transcribe','transcripcion', 3, 0, 5, 0, 0, 'Transcripción de la voz del usuario.')
on conflict (modelo) do nothing;

create table if not exists public.ia_config (
  id                       int primary key default 1 check (id = 1),
  tope_mensual_usd         numeric(10,2) not null default 150,
  tope_usuario_mensual_usd numeric(10,2) not null default 40,
  alerta_pct               int not null default 80,
  bloquear_al_tope         boolean not null default true,
  modelo_asesor            text not null default 'gpt-5.5',
  updated_at               timestamptz not null default now(),
  updated_by               uuid
);
insert into public.ia_config (id) values (1) on conflict do nothing;

create table if not exists public.ia_uso (
  id              bigserial primary key,
  created_at      timestamptz not null default now(),
  funcion         text not null,            -- asesor_cambios | asesor_pruebas | abstracto | voz | ingesta
  modelo          text,
  user_id         uuid,
  usuario         text,
  conversacion    text,
  consulta_id     bigint,
  tokens_entrada  int not null default 0,
  tokens_cache    int not null default 0,
  tokens_salida   int not null default 0,
  costo_usd       numeric(12,6) not null default 0,
  duracion_ms     int,
  estado          text not null default 'ok' check (estado in ('ok','error','en_curso','bloqueado')),
  detalle         jsonb not null default '{}'::jsonb
);
create index if not exists ia_uso_fecha_idx on public.ia_uso (created_at desc);
create index if not exists ia_uso_user_idx on public.ia_uso (user_id, created_at desc);

-- Costo de una llamada de texto con los precios vigentes
create or replace function public.ia_costo(p_modelo text, p_entrada int, p_cache int, p_salida int) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((
    (greatest(coalesce(p_entrada,0) - coalesce(p_cache,0), 0) * m.entrada_usd_m
     + coalesce(p_cache,0) * m.entrada_cache_usd_m
     + coalesce(p_salida,0) * m.salida_usd_m) / 1e6), 0)
  from public.ia_modelos m where m.modelo = p_modelo
  union all select 0 limit 1;
$$;

-- ¿Puede gastar? (lo consultan las Edge Functions antes de llamar a la IA)
create or replace function public.ia_puede_gastar(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.ia_config; mes timestamptz := date_trunc('month', now()); total numeric; propio numeric;
begin
  select * into c from public.ia_config where id = 1;
  select coalesce(sum(costo_usd),0) into total from public.ia_uso where created_at >= mes;
  select coalesce(sum(costo_usd),0) into propio from public.ia_uso where created_at >= mes and user_id = p_user;
  return jsonb_build_object(
    'ok', not c.bloquear_al_tope or (total < c.tope_mensual_usd and (c.tope_usuario_mensual_usd <= 0 or propio < c.tope_usuario_mensual_usd)),
    'gastado_mes', round(total, 4), 'tope_mes', c.tope_mensual_usd,
    'gastado_usuario', round(propio, 4), 'tope_usuario', c.tope_usuario_mensual_usd,
    'motivo', case when total >= c.tope_mensual_usd then 'Se alcanzó el tope de gasto de IA del mes.'
                   when c.tope_usuario_mensual_usd > 0 and propio >= c.tope_usuario_mensual_usd then 'Alcanzaste tu tope personal de gasto de IA del mes.' end);
end $$;

-- Resumen para el monitor (agregado en la base)
create or replace function public.ia_resumen(p_desde timestamptz, p_hasta timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.tiene_permiso('costos.ver') then raise exception 'Sin permiso para ver costos.'; end if;
  return jsonb_build_object(
    'total', (select jsonb_build_object('costo', coalesce(sum(costo_usd),0), 'llamadas', count(*), 'entrada', coalesce(sum(tokens_entrada),0), 'salida', coalesce(sum(tokens_salida),0), 'cache', coalesce(sum(tokens_cache),0))
              from public.ia_uso where created_at >= p_desde and created_at < p_hasta),
    'por_dia', (select coalesce(jsonb_agg(x order by x->>'dia'), '[]') from (
                  select jsonb_build_object('dia', to_char(created_at at time zone 'America/Costa_Rica', 'YYYY-MM-DD'), 'funcion', funcion, 'costo', sum(costo_usd), 'llamadas', count(*)) x
                  from public.ia_uso where created_at >= p_desde and created_at < p_hasta group by 1, funcion, to_char(created_at at time zone 'America/Costa_Rica', 'YYYY-MM-DD')) s),
    'por_funcion', (select coalesce(jsonb_agg(jsonb_build_object('funcion', funcion, 'costo', c, 'llamadas', n, 'prom_ms', ms) order by c desc), '[]') from (
                  select funcion, sum(costo_usd) c, count(*) n, avg(duracion_ms)::int ms from public.ia_uso where created_at >= p_desde and created_at < p_hasta group by funcion) s),
    'por_modelo', (select coalesce(jsonb_agg(jsonb_build_object('modelo', modelo, 'costo', c, 'llamadas', n, 'entrada', e, 'salida', o) order by c desc), '[]') from (
                  select coalesce(modelo,'—') modelo, sum(costo_usd) c, count(*) n, sum(tokens_entrada) e, sum(tokens_salida) o from public.ia_uso where created_at >= p_desde and created_at < p_hasta group by 1) s),
    'por_usuario', (select coalesce(jsonb_agg(jsonb_build_object('usuario', usuario, 'costo', c, 'llamadas', n) order by c desc), '[]') from (
                  select coalesce(u.usuario, p.nombre, p.email, 'Sistema') usuario, sum(u.costo_usd) c, count(*) n
                  from public.ia_uso u left join public.profiles p on p.id = u.user_id
                  where u.created_at >= p_desde and u.created_at < p_hasta group by 1) s),
    'mes', public.ia_puede_gastar(auth.uid()));
end $$;

alter table public.ia_modelos enable row level security;
alter table public.ia_config enable row level security;
alter table public.ia_uso enable row level security;
drop policy if exists ia_modelos_leer on public.ia_modelos;
create policy ia_modelos_leer on public.ia_modelos for select to authenticated using (true);
drop policy if exists ia_modelos_editar on public.ia_modelos;
create policy ia_modelos_editar on public.ia_modelos for all to authenticated using (public.tiene_permiso('costos.configurar')) with check (public.tiene_permiso('costos.configurar'));
drop policy if exists ia_config_leer on public.ia_config;
create policy ia_config_leer on public.ia_config for select to authenticated using (true);
drop policy if exists ia_config_editar on public.ia_config;
create policy ia_config_editar on public.ia_config for update to authenticated using (public.tiene_permiso('costos.configurar')) with check (public.tiene_permiso('costos.configurar'));
drop policy if exists ia_uso_leer on public.ia_uso;
create policy ia_uso_leer on public.ia_uso for select to authenticated using (public.tiene_permiso('costos.ver') or user_id = auth.uid());

create or replace function public.ia_config_autor() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now(); new.updated_by := coalesce(auth.uid(), new.updated_by);
  insert into public.auditoria (entidad, accion, detalle) values ('config', 'ia', jsonb_build_object('antes', to_jsonb(old), 'despues', to_jsonb(new)));
  return new;
end $$;
drop trigger if exists ia_config_autor on public.ia_config;
create trigger ia_config_autor before update on public.ia_config for each row execute function public.ia_config_autor();

-- ── Jobs programados ─────────────────────────────────────────────────────
create table if not exists public.jobs (
  id                text primary key,
  nombre            text not null,
  descripcion       text,
  motor             text not null check (motor in ('equipo','nube','permanente')),
  -- equipo: comando del despachador · nube: función SQL que corre pg_cron · permanente: proceso con latido
  ejecuta           text,
  config            jsonb not null default '{}'::jsonb,   -- { activo, frecuencia, timeout_min, limite_mensual_usd }
  limitaciones      jsonb not null default '[]'::jsonb,
  ejecutar_ahora    boolean not null default false,
  ultima_ejecucion  timestamptz,
  ultima_revision   timestamptz,                           -- latido
  equipo            text,
  orden             int not null default 100,
  updated_at        timestamptz not null default now(),
  updated_by        uuid
);
create table if not exists public.job_runs (
  id           bigserial primary key,
  job_id       text not null references public.jobs(id) on delete cascade,
  inicio       timestamptz not null default now(),
  fin          timestamptz,
  duracion_ms  int,
  estado       text not null check (estado in ('ok','error','omitido','en_curso')),
  disparo      text,                                       -- programado | manual | condicion
  costo_usd    numeric(10,4) not null default 0,
  mensaje      text,
  detalle      jsonb
);
create index if not exists job_runs_job_idx on public.job_runs (job_id, inicio desc);

alter table public.jobs enable row level security;
alter table public.job_runs enable row level security;
drop policy if exists jobs_leer on public.jobs;
create policy jobs_leer on public.jobs for select to authenticated using (public.tiene_permiso('jobs.ver') or public.tiene_permiso('asesor.pruebas'));
drop policy if exists jobs_editar on public.jobs;
create policy jobs_editar on public.jobs for update to authenticated using (public.tiene_permiso('jobs.configurar') or public.tiene_permiso('jobs.ejecutar'))
  with check (public.tiene_permiso('jobs.configurar') or public.tiene_permiso('jobs.ejecutar'));
drop policy if exists job_runs_leer on public.job_runs;
create policy job_runs_leer on public.job_runs for select to authenticated using (public.tiene_permiso('jobs.ver'));

-- quien solo puede «ejecutar» no cambia la configuración
create or replace function public.jobs_proteger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.tiene_permiso('jobs.configurar') then
    new.config := old.config; new.nombre := old.nombre; new.descripcion := old.descripcion; new.ejecuta := old.ejecuta; new.motor := old.motor;
  end if;
  if auth.uid() is not null then new.updated_by := auth.uid(); new.updated_at := now(); end if;
  return new;
end $$;
drop trigger if exists jobs_proteger on public.jobs;
create trigger jobs_proteger before update on public.jobs for each row execute function public.jobs_proteger();

-- ¿Le toca correr? Misma lógica que web/src/lib/frecuencia.js, en hora de Costa Rica.
-- { tipo:"cada_minutos", minutos } · { tipo:"cada_horas", horas } · { tipo:"diaria", hora } · { tipo:"semanal", dias:[1..7], hora }
create or replace function public.job_toca(f jsonb, ultima timestamptz, ahora timestamptz default now()) returns boolean
language plpgsql stable set search_path = public as $$
declare ref timestamptz := coalesce(ultima, ahora); l timestamp; c timestamp; dias int[]; h int; m int;
begin
  if f is null then return false; end if;
  if f->>'tipo' = 'cada_minutos' then return ref + make_interval(mins => (f->>'minutos')::int) <= ahora; end if;
  if f->>'tipo' = 'cada_horas' then return ref + make_interval(hours => (f->>'horas')::int) <= ahora; end if;
  h := split_part(coalesce(f->>'hora','00:00'), ':', 1)::int; m := split_part(coalesce(f->>'hora','00:00'), ':', 2)::int;
  dias := case when f->>'tipo' = 'diaria' then array[1,2,3,4,5,6,7] else array(select jsonb_array_elements_text(f->'dias')::int) end;
  l := ref at time zone 'America/Costa_Rica';
  for k in 0..7 loop
    c := date_trunc('day', l) + make_interval(days => k, hours => h, mins => m);
    if c > l and extract(isodow from c)::int = any(dias) then
      return (c at time zone 'America/Costa_Rica') <= ahora;
    end if;
  end loop;
  return false;
end $$;

-- ── Funciones que corren los jobs «nube» ─────────────────────────────────
create or replace function public.job_limpiar_bd_consultas() returns text
language plpgsql security definer set search_path = public as $$
declare n int; v int;
begin
  -- consultas que el puente nunca tomó
  update public.bd_consultas set estado = 'vencida', error = 'El puente no la tomó a tiempo.'
  where estado in ('pendiente','ejecutando') and created_at < now() - interval '3 minutes';
  get diagnostics v = row_count;
  delete from public.bd_consultas where created_at < now() - interval '30 days';
  get diagnostics n = row_count;
  return format('%s consultas vencidas, %s borradas (más de 30 días)', v, n);
end $$;

create or replace function public.job_cerrar_voz() returns text
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.ia_uso set estado = 'ok', detalle = detalle || '{"cierre":"automático: se cerró sin despedida"}'::jsonb
  where funcion = 'voz' and estado = 'en_curso' and created_at < now() - interval '40 minutes';
  get diagnostics n = row_count;
  return format('%s conversaciones de voz cerradas', n);
end $$;

create or replace function public.job_resumen_costos() returns text
language plpgsql security definer set search_path = public as $$
declare c public.ia_config; total numeric;
begin
  select * into c from public.ia_config where id = 1;
  select coalesce(sum(costo_usd),0) into total from public.ia_uso where created_at >= date_trunc('month', now());
  return format('Gasto de IA del mes: US$ %s de US$ %s (%s%%)%s', round(total, 2), c.tope_mensual_usd,
    round(100 * total / nullif(c.tope_mensual_usd, 0)), case when total >= c.tope_mensual_usd * c.alerta_pct / 100.0 then ' · ALERTA: superó el umbral' else '' end);
end $$;

-- Despachador de la nube: pg_cron lo llama cada 5 minutos
create or replace function public.jobs_tick() returns void
language plpgsql security definer set search_path = public as $$
declare j public.jobs; t0 timestamptz; msg text; manual boolean;
begin
  for j in select * from public.jobs where motor = 'nube' order by orden loop
    manual := j.ejecutar_ahora;
    if not manual and not (coalesce((j.config->>'activo')::boolean, false) and public.job_toca(j.config->'frecuencia', j.ultima_ejecucion)) then continue; end if;
    -- lista blanca: solo funciones job_*
    if j.ejecuta !~ '^job_[a-z_]+$' then continue; end if;
    t0 := clock_timestamp();
    update public.jobs set ejecutar_ahora = false, ultima_ejecucion = t0 where id = j.id;
    begin
      execute format('select public.%I()', j.ejecuta) into msg;
      insert into public.job_runs (job_id, inicio, fin, duracion_ms, estado, disparo, mensaje)
      values (j.id, t0, clock_timestamp(), extract(milliseconds from clock_timestamp() - t0)::int, 'ok', case when manual then 'manual' else 'programado' end, msg);
    exception when others then
      insert into public.job_runs (job_id, inicio, fin, duracion_ms, estado, disparo, mensaje)
      values (j.id, t0, clock_timestamp(), extract(milliseconds from clock_timestamp() - t0)::int, 'error', case when manual then 'manual' else 'programado' end, left(sqlerrm, 500));
    end;
  end loop;
  update public.jobs set ultima_revision = now() where id = 'despachador_nube';
  delete from public.job_runs where inicio < now() - interval '90 days';
end $$;

-- ── Catálogo de jobs ─────────────────────────────────────────────────────
insert into public.jobs (id, nombre, descripcion, motor, ejecuta, config, limitaciones, orden) values
('despachador', 'Despachador del equipo',
 'Revisa cada 5 minutos la configuración de los jobs «equipo» y ejecuta los que tocan (o los pedidos con «Ejecutar ahora»). Si el puente de datos dejó de latir, lo vuelve a levantar.',
 'equipo', 'node worker/despachador.js',
 '{"activo":true,"frecuencia":{"tipo":"cada_minutos","minutos":5},"timeout_min":60}',
 '["Corre en un equipo de la red de OLO, encendido y con la sesión iniciada (tarea de Windows «Asesor OLO ePRAC - Despachador»).", "Si el equipo está apagado ningún job «equipo» corre; al volver, ejecuta los pendientes una sola vez."]', 0),
('eprac_docs', 'Documentación ePRAC',
 'Procesa los documentos cargados en Documentación oficial ePRAC (Word, PDF y Excel): extrae el texto, lo estructura con la plantilla de ePRAC, detecta tablas, pantallas y procesos (con el catálogo del BPA, vía API), cruza las interfaces de los Excel con la estructura EN VIVO de QA y producción y actualiza el índice del asesor. Si no hay cargas pendientes, no corre.',
 'equipo', 'node worker/ingestar.mjs --solo-si-pendientes',
 '{"activo":true,"frecuencia":{"tipo":"cada_minutos","minutos":5},"timeout_min":20,"por_condicion":true}',
 '["Los PDF necesitan pdftotext (Poppler) en el equipo; los PDF escaneados sin texto no se pueden leer.", "Excel: solo .xlsx y .xlsm; un libro con contraseña no se puede leer.", "El cruce con QA y PROD lee la estructura real de las bases: el equipo debe estar en la red de OLO."]', 1),
('puente_bd', 'Puente de datos (Asesor de pruebas)',
 'Proceso permanente: ejecuta en SOLO LECTURA las consultas del Asesor de pruebas a las bases de eFlow, eIntegra (EPA, COFERSA, MAYOREO) y Torre de Control, en PROD y QA. Late cada 20 s; si deja de latir, el despachador lo relanza.',
 'permanente', 'node worker/puente.js',
 '{"activo":true}',
 '["Solo lectura: el usuario de integración es db_datareader y el puente solo acepta sus plantillas o un SELECT validado (sin DML/DDL/EXEC), con máximo 200 filas y 25 s.", "Si el equipo se apaga, el asesor de pruebas responde con lo que sabe y avisa que no pudo consultar las bases."]', 2),
('despachador_nube', 'Despachador de la nube (pg_cron)',
 'Corre dentro de la base cada 5 minutos y ejecuta los jobs «nube». No depende de ningún equipo.',
 'nube', null, '{"activo":true,"frecuencia":{"tipo":"cada_minutos","minutos":5}}', '[]', 3),
('limpieza_puente', 'Limpieza de la cola del puente',
 'Marca como vencidas las consultas a las bases que nadie tomó y borra las de más de 30 días.',
 'nube', 'job_limpiar_bd_consultas', '{"activo":true,"frecuencia":{"tipo":"cada_horas","horas":1}}', '[]', 4),
('cierre_voz', 'Cierre de conversaciones de voz',
 'Cierra las conversaciones de voz que quedaron abiertas (navegador cerrado sin despedirse) para que su costo quede cerrado.',
 'nube', 'job_cerrar_voz', '{"activo":true,"frecuencia":{"tipo":"cada_minutos","minutos":30}}', '[]', 5),
('resumen_costos', 'Resumen diario de costos de IA',
 'Deja cada día el gasto de IA acumulado del mes y avisa si superó el umbral de alerta.',
 'nube', 'job_resumen_costos', '{"activo":true,"frecuencia":{"tipo":"diaria","hora":"07:00"}}', '[]', 6)
on conflict (id) do nothing;

-- pg_cron: el despachador de la nube cada 5 minutos
select cron.unschedule(jobid) from cron.job where jobname = 'asesor-jobs-tick';
select cron.schedule('asesor-jobs-tick', '*/5 * * * *', 'select public.jobs_tick()');

-- ── Asesor por voz: configuración (modelo, voz, tope y precios por tipo de token) ─
alter table public.ia_config add column if not exists voz jsonb not null default
  '{"activo":true,"modelo":"gpt-realtime-mini","voz":"cedar","transcripcion":"gpt-4o-mini-transcribe","limite_mensual_usd":20,"max_minutos":20,"max_tokens_respuesta":1200,"retencion_historial":0.5,"precios_usd_millon":{"audio_entrada":10,"audio_entrada_cache":0.3,"texto_entrada":0.6,"texto_entrada_cache":0.06,"audio_salida":20,"texto_salida":2.4,"transcripcion_entrada":3,"transcripcion_salida":5}}'::jsonb;
