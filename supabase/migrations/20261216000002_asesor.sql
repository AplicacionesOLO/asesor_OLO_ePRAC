-- ═════════════════════════════════════════════════════════════════════════
-- Asesor OLO ePRAC · 2. ASESOR (nativo de este proyecto)
--
--  Documentación oficial ePRAC : solicitudes_cambio, eprac_cargas (+ bucket eprac-docs),
--                                interfaces_spec (Excel de interfaces cruzado con QA/PROD)
--  Conocimiento abstracto      : asesor_abstracto (+ bucket asesor-abstracto)
--  Conversaciones (memoria)    : asesor_consultas
--  Puente a las bases          : bd_consultas (cola que atiende worker/puente.js)
--  Índice de búsqueda          : asesor_docs — SOLO lo nativo (solicitud, desarrollo,
--                                estandar, interfaz, planilla, consulta, abstracto).
--  La base de conocimiento del BPA (tablas, pantallas, procesos, reglas, AppOLO)
--  NO vive aquí: se consulta en vivo por la API del BPA (función bpa-conocimiento).
-- ═════════════════════════════════════════════════════════════════════════

-- unaccent no es IMMUTABLE: envoltorio para poder indexar
create or replace function public.asesor_norm(t text) returns text
language sql immutable parallel safe set search_path = public, extensions as $$
  select lower(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(t, '')))
$$;

-- ── Índice de búsqueda de lo nativo ──────────────────────────────────────
create table if not exists public.asesor_docs (
  id          text primary key,                   -- tipo:ref
  tipo        text not null check (tipo in ('solicitud','desarrollo','estandar','interfaz','planilla','consulta','abstracto','contexto')),
  ref         text not null,
  titulo      text not null,
  texto       text not null,
  meta        jsonb not null default '{}'::jsonb,
  fts         tsvector generated always as (
                setweight(to_tsvector('spanish', public.asesor_norm(titulo)), 'A') ||
                setweight(to_tsvector('spanish', public.asesor_norm(left(texto, 200000))), 'B')) stored,
  updated_at  timestamptz not null default now()
);
create index if not exists asesor_docs_fts_idx on public.asesor_docs using gin (fts);
create index if not exists asesor_docs_tipo_idx on public.asesor_docs (tipo, ref);

-- Búsqueda: texto completo en español sin acentos; OR entre palabras, por relevancia
create or replace function public.asesor_buscar(q text, tipos text[] default null, lim int default 10)
returns table (id text, tipo text, ref text, titulo text, fragmento text, meta jsonb, rango real)
language sql stable security invoker set search_path = public, extensions as $$
  with consulta as (
    select to_tsquery('spanish', string_agg(w || ':*', ' | ')) tq
    from regexp_split_to_table(public.asesor_norm(q), '[^a-z0-9_]+') w
    where length(w) >= 3
  )
  select d.id, d.tipo, d.ref, d.titulo,
         ts_headline('spanish', left(d.texto, 20000), c.tq, 'MaxFragments=2, MaxWords=35, MinWords=12, StartSel=«, StopSel=»') fragmento,
         d.meta, ts_rank(d.fts, c.tq) rango
  from public.asesor_docs d, consulta c
  where c.tq is not null and d.fts @@ c.tq and (tipos is null or d.tipo = any(tipos))
  order by rango desc
  limit greatest(1, least(lim, 25));
$$;

-- ── Documentación oficial ePRAC ──────────────────────────────────────────
create table if not exists public.solicitudes_cambio (
  id               text primary key,
  titulo           text not null,
  archivo          text,
  numero_eprac     text,
  cliente          text, almacen text, compania text,
  solicitante      text, fecha date, modulo text, prioridad text,
  como             text, necesito text, para text,
  situacion_actual text,
  descripcion      text,
  atencion         jsonb not null default '{}'::jsonb,
  entidades        jsonb not null default '{}'::jsonb,
  estado           text not null default 'por_definir' check (estado in ('aplicada','en_desarrollo','pendiente','rechazada','por_definir')),
  notas            text,
  hash             text,
  relacion         jsonb,
  proforma         text,
  verificado       boolean not null default false,
  verificado_fuente text,
  verificado_coincidencia text,
  origen           text not null default 'documento',
  updated_at       timestamptz not null default now(),
  updated_by       uuid
);

create or replace function public.solicitudes_cambio_autor() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then new.updated_by := auth.uid(); end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists solicitudes_cambio_autor on public.solicitudes_cambio;
create trigger solicitudes_cambio_autor before update on public.solicitudes_cambio for each row execute function public.solicitudes_cambio_autor();

create table if not exists public.eprac_cargas (
  id            uuid primary key default gen_random_uuid(),
  nombre        text not null,
  path          text not null unique,
  tamano        int,
  estado        text not null default 'pendiente' check (estado in ('pendiente','procesando','procesado','duplicado','error')),
  tipo          text,
  solicitud_id  text,
  mensaje       text,
  subido_por    uuid default auth.uid(),
  subido_nombre text,
  created_at    timestamptz not null default now(),
  procesado_at  timestamptz
);
create index if not exists eprac_cargas_fecha_idx on public.eprac_cargas (created_at desc);

create table if not exists public.interfaces_spec (
  id          text primary key,
  cliente     text,
  interfaz    text not null,
  tabla       text,
  tabla_bd    text,
  hoja        text not null,
  oculta      boolean not null default false,
  documento   text not null,
  archivo     text,
  direccion   text,
  descripcion text,
  origen      text,
  notas       jsonb not null default '[]'::jsonb,
  campos      jsonb not null default '[]'::jsonb,
  ambientes   jsonb not null default '{}'::jsonb,
  hallazgos   jsonb not null default '[]'::jsonb,
  carga_id    uuid,
  carga_path  text,
  snapshot    text,
  updated_at  timestamptz not null default now()
);
create index if not exists interfaces_spec_interfaz_idx on public.interfaces_spec (upper(interfaz));

-- ── Conocimiento abstracto ───────────────────────────────────────────────
create table if not exists public.asesor_abstracto (
  id             uuid primary key default gen_random_uuid(),
  titulo         text,
  fuente         text not null default 'nota',
  contenido      text,
  archivo_path   text,
  archivo_nombre text,
  mime           text,
  estado         text not null default 'pendiente' check (estado in ('pendiente','procesando','listo','error')),
  categoria      text,
  resultado      jsonb,
  error          text,
  modelo         text,
  tokens_entrada int, tokens_salida int,
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  procesado_at   timestamptz
);
create index if not exists asesor_abstracto_fecha_idx on public.asesor_abstracto (created_at desc);

-- ── Conversaciones con el asesor ─────────────────────────────────────────
create table if not exists public.asesor_consultas (
  id            bigserial primary key,
  pregunta      text not null,
  respuesta     jsonb,
  modo          text not null default 'cambios' check (modo in ('cambios','pruebas')),
  modelo        text,
  tokens_entrada int, tokens_salida int,
  costo_usd     numeric(10,4) not null default 0,
  herramientas  jsonb,
  duracion_ms   int,
  conversacion  text,
  adjuntos      jsonb not null default '[]'::jsonb,
  user_id       uuid default auth.uid(),
  usuario       text,                 -- nombre o correo (para conversaciones migradas del BPA)
  created_at    timestamptz not null default now()
);
create index if not exists asesor_consultas_conv_idx on public.asesor_consultas (conversacion, created_at);
create index if not exists asesor_consultas_user_idx on public.asesor_consultas (user_id, created_at desc);

-- ── Cola del puente de datos (bases SQL Server con IP privada) ───────────
create table if not exists public.bd_consultas (
  id            bigserial primary key,
  plantilla     text not null check (plantilla in ('rastrear_documento','errores_recientes','consulta_sql','bases')),
  parametros    jsonb not null default '{}'::jsonb,
  estado        text not null default 'pendiente' check (estado in ('pendiente','ejecutando','listo','error','vencida')),
  resultado     jsonb,
  error         text,
  duracion_ms   int,
  equipo        text,
  conversacion  text,
  pedida_por    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  iniciada_at   timestamptz,
  terminada_at  timestamptz
);
create index if not exists bd_consultas_pendientes_idx on public.bd_consultas (estado, id) where estado in ('pendiente','ejecutando');
create index if not exists bd_consultas_fecha_idx on public.bd_consultas (created_at desc);

-- ── RLS por permisos ─────────────────────────────────────────────────────
alter table public.asesor_docs enable row level security;
alter table public.solicitudes_cambio enable row level security;
alter table public.eprac_cargas enable row level security;
alter table public.interfaces_spec enable row level security;
alter table public.asesor_abstracto enable row level security;
alter table public.asesor_consultas enable row level security;
alter table public.bd_consultas enable row level security;

-- quien usa el asesor (cualquiera de sus vistas)
create or replace function public.usa_asesor() returns boolean
language sql stable security definer set search_path = public as $$
  select public.tiene_permiso('asesor.cambios') or public.tiene_permiso('asesor.pruebas');
$$;

-- asesor_docs: se lee según el tipo; lo escribe la ingesta (clave de servicio) y las funciones
drop policy if exists asesor_docs_leer on public.asesor_docs;
create policy asesor_docs_leer on public.asesor_docs for select to authenticated using (
  public.usa_asesor()
  or (tipo in ('solicitud','desarrollo','estandar','interfaz','planilla','contexto') and public.tiene_permiso('eprac.ver'))
  or (tipo = 'abstracto' and public.tiene_permiso('abstracto.ver')));
drop policy if exists asesor_docs_consulta on public.asesor_docs;
create policy asesor_docs_consulta on public.asesor_docs for insert to authenticated with check (tipo = 'consulta' and public.usa_asesor());
drop policy if exists asesor_docs_borrar on public.asesor_docs;
create policy asesor_docs_borrar on public.asesor_docs for delete to authenticated using (
  (tipo = 'consulta' and public.tiene_permiso('asesor.conversaciones.eliminar'))
  or (tipo = 'abstracto' and public.tiene_permiso('abstracto.eliminar'))
  or (tipo <> 'consulta' and tipo <> 'abstracto' and public.tiene_permiso('eprac.eliminar')));

drop policy if exists solicitudes_leer on public.solicitudes_cambio;
create policy solicitudes_leer on public.solicitudes_cambio for select to authenticated using (public.tiene_permiso('eprac.ver') or public.usa_asesor());
drop policy if exists solicitudes_editar on public.solicitudes_cambio;
create policy solicitudes_editar on public.solicitudes_cambio for update to authenticated using (public.tiene_permiso('eprac.editar')) with check (public.tiene_permiso('eprac.editar'));

drop policy if exists eprac_cargas_leer on public.eprac_cargas;
create policy eprac_cargas_leer on public.eprac_cargas for select to authenticated using (public.tiene_permiso('eprac.ver') or public.usa_asesor());
drop policy if exists eprac_cargas_crear on public.eprac_cargas;
create policy eprac_cargas_crear on public.eprac_cargas for insert to authenticated with check (public.tiene_permiso('eprac.cargar') or public.usa_asesor());
drop policy if exists eprac_cargas_editar on public.eprac_cargas;
create policy eprac_cargas_editar on public.eprac_cargas for update to authenticated using (public.tiene_permiso('eprac.cargar')) with check (public.tiene_permiso('eprac.cargar'));
drop policy if exists eprac_cargas_borrar on public.eprac_cargas;
create policy eprac_cargas_borrar on public.eprac_cargas for delete to authenticated using (public.tiene_permiso('eprac.eliminar'));

drop policy if exists interfaces_leer on public.interfaces_spec;
create policy interfaces_leer on public.interfaces_spec for select to authenticated using (public.tiene_permiso('eprac.ver') or public.usa_asesor());

drop policy if exists abstracto_leer on public.asesor_abstracto;
create policy abstracto_leer on public.asesor_abstracto for select to authenticated using (public.tiene_permiso('abstracto.ver') or public.usa_asesor());
drop policy if exists abstracto_crear on public.asesor_abstracto;
create policy abstracto_crear on public.asesor_abstracto for insert to authenticated with check (public.tiene_permiso('abstracto.cargar') or public.usa_asesor());
drop policy if exists abstracto_editar on public.asesor_abstracto;
create policy abstracto_editar on public.asesor_abstracto for update to authenticated using (public.tiene_permiso('abstracto.cargar')) with check (public.tiene_permiso('abstracto.cargar'));
drop policy if exists abstracto_borrar on public.asesor_abstracto;
create policy abstracto_borrar on public.asesor_abstracto for delete to authenticated using (public.tiene_permiso('abstracto.eliminar'));

-- conversaciones: cada quien las suyas; con «asesor.conversaciones.todas», las de todos
drop policy if exists consultas_leer on public.asesor_consultas;
create policy consultas_leer on public.asesor_consultas for select to authenticated using (
  public.usa_asesor() and (user_id = auth.uid() or public.tiene_permiso('asesor.conversaciones.todas')));
drop policy if exists consultas_borrar on public.asesor_consultas;
create policy consultas_borrar on public.asesor_consultas for delete to authenticated using (public.tiene_permiso('asesor.conversaciones.eliminar'));

drop policy if exists bd_consultas_leer on public.bd_consultas;
create policy bd_consultas_leer on public.bd_consultas for select to authenticated using (public.tiene_permiso('asesor.pruebas'));

-- ── Buckets privados ─────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit) values
  ('eprac-docs', 'eprac-docs', false, 20971520),
  ('asesor-abstracto', 'asesor-abstracto', false, 15728640)
on conflict (id) do update set public = false;

drop policy if exists eprac_docs_leer on storage.objects;
create policy eprac_docs_leer on storage.objects for select to authenticated using (bucket_id = 'eprac-docs' and (public.tiene_permiso('eprac.ver') or public.usa_asesor()));
drop policy if exists eprac_docs_subir on storage.objects;
create policy eprac_docs_subir on storage.objects for insert to authenticated with check (bucket_id = 'eprac-docs' and (public.tiene_permiso('eprac.cargar') or public.usa_asesor()));
drop policy if exists eprac_docs_borrar on storage.objects;
create policy eprac_docs_borrar on storage.objects for delete to authenticated using (bucket_id = 'eprac-docs' and public.tiene_permiso('eprac.eliminar'));

drop policy if exists abstracto_obj_leer on storage.objects;
create policy abstracto_obj_leer on storage.objects for select to authenticated using (bucket_id = 'asesor-abstracto' and (public.tiene_permiso('abstracto.ver') or public.usa_asesor()));
drop policy if exists abstracto_obj_subir on storage.objects;
create policy abstracto_obj_subir on storage.objects for insert to authenticated with check (bucket_id = 'asesor-abstracto' and (public.tiene_permiso('abstracto.cargar') or public.usa_asesor()));
drop policy if exists abstracto_obj_borrar on storage.objects;
create policy abstracto_obj_borrar on storage.objects for delete to authenticated using (bucket_id = 'asesor-abstracto' and public.tiene_permiso('abstracto.eliminar'));
