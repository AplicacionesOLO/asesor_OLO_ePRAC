-- ═════════════════════════════════════════════════════════════════════════
-- Análisis en segundo plano y banco de casos
--  · asesor_trabajos: cada pregunta al asesor es un trabajo. La Edge Function
--    «asesor» lo avanza por tramos (~100 s) y se vuelve a llamar sola hasta
--    terminar (el modelo corre en modo background de OpenAI). La web consulta el
--    estado y la fase. asesor_trabajos_rescate() (pg_cron, cada minuto) relanza
--    un trabajo que se quedó quieto.
--  · asesor_casos: casos resueltos (pregunta, evidencia, causa real y solución)
--    para medir la precisión del asesor.
--  · asesor_evaluaciones / asesor_evaluacion_resultados: cada corrida del banco;
--    un juez califica en qué posición quedó la causa real.
-- Permiso nuevo: asesor.casos.
-- ═════════════════════════════════════════════════════════════════════════

insert into public.permisos (clave, modulo, nombre, descripcion, sensible, orden) values
  ('asesor.casos', 'Asesor', 'Banco de casos y evaluaciones', 'Casos resueltos para medir la precisión del asesor y correr evaluaciones (tienen costo).', true, 15)
on conflict (clave) do nothing;
insert into public.rol_permisos (rol, permiso) values ('lider', 'asesor.casos') on conflict do nothing;

-- ── casos ───────────────────────────────────────────────────────────────
create table if not exists public.asesor_casos (
  id                  bigint generated always as identity primary key,
  titulo              text not null check (length(titulo) between 3 and 200),
  modo                text not null default 'pruebas' check (modo in ('pruebas','cambios')),
  ficha               jsonb,                       -- pruebas: {tipo, cliente, objetivo} · cambios: {paises}
  pregunta            text not null check (length(pregunta) between 5 and 20000),
  adjuntos            jsonb not null default '[]', -- [{nombre, tipo, texto}] evidencia en texto
  causa_real          text not null check (length(causa_real) between 5 and 8000),
  solucion            text,
  claves              text[] not null default '{}',-- palabras que deberían aparecer en la causa (ayudan al juez)
  consultas_excluidas bigint[] not null default '{}', -- consultas del caso real: el asesor no las ve al evaluar
  fuente              text,
  activo              boolean not null default true,
  user_id             uuid default auth.uid(),
  usuario             text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table if not exists public.asesor_evaluaciones (
  id           bigint generated always as identity primary key,
  etiqueta     text,
  modelo       text,
  razonamiento text,
  estado       text not null default 'corriendo' check (estado in ('corriendo','listo','cancelado')),
  total        int not null default 0,
  terminados   int not null default 0,
  top1         int not null default 0,
  top3         int not null default 0,
  errores      int not null default 0,
  costo_usd    numeric(12,4) not null default 0,
  user_id      uuid,
  usuario      text,
  created_at   timestamptz not null default now(),
  terminada_at timestamptz
);

-- ── trabajos ────────────────────────────────────────────────────────────
create table if not exists public.asesor_trabajos (
  id              bigint generated always as identity primary key,
  user_id         uuid,
  usuario         text,
  modo            text not null check (modo in ('pruebas','cambios')),
  conversacion    text,
  pregunta        text not null,
  modelo          text not null,
  estado          text not null default 'en_cola' check (estado in ('en_cola','analizando','listo','error','cancelado')),
  fase            text,
  peticion        jsonb not null default '{}',     -- instrucciones, entrada inicial, adjuntos, exclusiones
  respuesta_id    text,                            -- respuesta de OpenAI en curso (background)
  anterior        text,                            -- última respuesta completada (previous_response_id)
  pendiente       jsonb,                           -- salidas de herramientas por enviar al modelo
  vueltas         int not null default 0,
  registro        jsonb not null default '[]',     -- herramientas usadas
  consumo         jsonb not null default '{"entrada":0,"cache":0,"salida":0}',
  resultado       jsonb,                           -- lo que recibe la web al terminar
  error           text,
  consulta_id     bigint,
  evaluacion_id   bigint references public.asesor_evaluaciones(id) on delete cascade,
  caso_id         bigint references public.asesor_casos(id) on delete set null,
  bloqueado_hasta timestamptz,                     -- turno de un tramo (evita dos tramos a la vez)
  iniciado_at     timestamptz,
  actualizado_at  timestamptz not null default now(),
  created_at      timestamptz not null default now()
);
create index if not exists asesor_trabajos_vivos_idx on public.asesor_trabajos (estado, actualizado_at) where estado in ('en_cola','analizando');
create index if not exists asesor_trabajos_eval_idx on public.asesor_trabajos (evaluacion_id) where evaluacion_id is not null;

create table if not exists public.asesor_evaluacion_resultados (
  id              bigint generated always as identity primary key,
  evaluacion_id   bigint not null references public.asesor_evaluaciones(id) on delete cascade,
  caso_id         bigint references public.asesor_casos(id) on delete cascade,
  trabajo_id      bigint references public.asesor_trabajos(id) on delete set null,
  estado          text not null default 'en_cola' check (estado in ('en_cola','analizando','listo','error')),
  posicion        int,                             -- 1 = la causa real fue la principal; null = no apareció
  juicio          text,
  causa_principal text,
  respuesta       jsonb,
  duracion_ms     int,
  costo_usd       numeric(12,4),
  error           text,
  created_at      timestamptz not null default now(),
  unique (evaluacion_id, caso_id)
);

-- ── RLS ─────────────────────────────────────────────────────────────────
alter table public.asesor_casos enable row level security;
alter table public.asesor_evaluaciones enable row level security;
alter table public.asesor_trabajos enable row level security;
alter table public.asesor_evaluacion_resultados enable row level security;

drop policy if exists casos_leer on public.asesor_casos;
create policy casos_leer on public.asesor_casos for select to authenticated using (public.tiene_permiso('asesor.casos'));
drop policy if exists casos_crear on public.asesor_casos;
create policy casos_crear on public.asesor_casos for insert to authenticated with check (public.tiene_permiso('asesor.casos'));
drop policy if exists casos_editar on public.asesor_casos;
create policy casos_editar on public.asesor_casos for update to authenticated using (public.tiene_permiso('asesor.casos')) with check (public.tiene_permiso('asesor.casos'));
drop policy if exists casos_borrar on public.asesor_casos;
create policy casos_borrar on public.asesor_casos for delete to authenticated using (public.tiene_permiso('asesor.casos'));

drop policy if exists evaluaciones_leer on public.asesor_evaluaciones;
create policy evaluaciones_leer on public.asesor_evaluaciones for select to authenticated using (public.tiene_permiso('asesor.casos'));
drop policy if exists evaluaciones_borrar on public.asesor_evaluaciones;
create policy evaluaciones_borrar on public.asesor_evaluaciones for delete to authenticated using (public.tiene_permiso('asesor.casos'));
drop policy if exists eval_resultados_leer on public.asesor_evaluacion_resultados;
create policy eval_resultados_leer on public.asesor_evaluacion_resultados for select to authenticated using (public.tiene_permiso('asesor.casos'));

-- cada quien ve sus trabajos (estado y fase); el banco de casos ve los de las evaluaciones
drop policy if exists trabajos_leer on public.asesor_trabajos;
create policy trabajos_leer on public.asesor_trabajos for select to authenticated
  using (user_id = auth.uid() or public.tiene_permiso('asesor.conversaciones.todas') or (evaluacion_id is not null and public.tiene_permiso('asesor.casos')));

create or replace function public.asesor_casos_tocar() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists asesor_casos_tocar on public.asesor_casos;
create trigger asesor_casos_tocar before update on public.asesor_casos for each row execute function public.asesor_casos_tocar();

-- ── turno de un tramo: lo toma solo si nadie más lo tiene ──────────────
create or replace function public.asesor_trabajo_tomar(p_id bigint, p_segundos int default 140)
returns setof public.asesor_trabajos language sql security definer set search_path = public as $$
  update public.asesor_trabajos
     set bloqueado_hasta = now() + make_interval(secs => p_segundos),
         estado = case when estado = 'en_cola' then 'analizando' else estado end,
         iniciado_at = coalesce(iniciado_at, now()), actualizado_at = now()
   where id = p_id and estado in ('en_cola','analizando') and (bloqueado_hasta is null or bloqueado_hasta < now())
  returning *;
$$;
revoke execute on function public.asesor_trabajo_tomar(bigint, int) from public, anon, authenticated;

-- ── resumen de una evaluación ───────────────────────────────────────────
create or replace function public.asesor_evaluacion_resumen(p_id bigint) returns void
language sql security definer set search_path = public as $$
  update public.asesor_evaluaciones e set
    terminados = r.terminados, top1 = r.top1, top3 = r.top3, errores = r.errores, costo_usd = r.costo,
    estado = case when e.estado = 'corriendo' and r.terminados >= e.total then 'listo' else e.estado end,
    terminada_at = case when e.terminada_at is null and r.terminados >= e.total then now() else e.terminada_at end
  from (select count(*) filter (where estado in ('listo','error')) terminados,
               count(*) filter (where posicion = 1) top1,
               count(*) filter (where posicion between 1 and 3) top3,
               count(*) filter (where estado = 'error') errores,
               coalesce(sum(costo_usd), 0) costo
          from public.asesor_evaluacion_resultados where evaluacion_id = p_id) r
  where e.id = p_id;
$$;
revoke execute on function public.asesor_evaluacion_resumen(bigint) from public, anon, authenticated;

-- ── rescate (pg_cron, cada minuto): relanza los trabajos quietos y corta los eternos ──
-- La URL, la llave anon y la clave de los tramos viven en Vault (crear_proyecto.mjs --solo secretos).
create or replace function public.asesor_trabajos_rescate() returns text
language plpgsql security definer set search_path = public as $$
declare url text; clave text; anon text; t record; n int := 0; m int := 0;
begin
  -- más de 20 minutos sin terminar: error (y su resultado de evaluación)
  for t in update public.asesor_trabajos set estado = 'error', error = 'El análisis superó los 20 minutos y se detuvo.', fase = null, bloqueado_hasta = null
            where estado in ('en_cola','analizando') and coalesce(iniciado_at, created_at) < now() - interval '20 minutes'
              and not (evaluacion_id is not null and estado = 'en_cola')
            returning id, evaluacion_id loop
    m := m + 1;
    if t.evaluacion_id is not null then
      update public.asesor_evaluacion_resultados set estado = 'error', error = 'El análisis superó los 20 minutos.' where trabajo_id = t.id;
      perform public.asesor_evaluacion_resumen(t.evaluacion_id);
    end if;
  end loop;
  select decrypted_secret into url from vault.decrypted_secrets where name = 'asesor_tick_url';
  select decrypted_secret into clave from vault.decrypted_secrets where name = 'asesor_tick_clave';
  select decrypted_secret into anon from vault.decrypted_secrets where name = 'asesor_anon_key';
  if url is null or clave is null or anon is null then return 'Faltan asesor_tick_url / asesor_tick_clave / asesor_anon_key en Vault.'; end if;
  for t in select id from public.asesor_trabajos
            where estado in ('en_cola','analizando') and (bloqueado_hasta is null or bloqueado_hasta < now())
              and actualizado_at < now() - interval '45 seconds'
              and not (evaluacion_id is not null and estado = 'en_cola')   -- los de una evaluación esperan su turno
            order by id limit 10 loop
    perform net.http_post(url := url, body := jsonb_build_object('accion', 'tick', 'trabajo_id', t.id),
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || anon, 'apikey', anon, 'x-tick-key', clave),
      timeout_milliseconds := 5000);
    n := n + 1;
  end loop;
  return format('%s relanzados, %s detenidos', n, m);
end $$;
revoke execute on function public.asesor_trabajos_rescate() from public, anon, authenticated;

select cron.unschedule('asesor-trabajos-rescate') where exists (select 1 from cron.job where jobname = 'asesor-trabajos-rescate');
select cron.schedule('asesor-trabajos-rescate', '* * * * *', 'select public.asesor_trabajos_rescate()');
