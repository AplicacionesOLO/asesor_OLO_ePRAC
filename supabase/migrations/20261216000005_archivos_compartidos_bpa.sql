-- ═══════════════════════════════════════════════════════════════════════════
-- ARCHIVOS COMPARTIDOS CON EL BPA (en los dos sentidos)
--  Documentación ePRAC (eprac_cargas · eprac-docs), conocimiento abstracto
--  (asesor_abstracto · asesor-abstracto) y manuales del BPA-BOT (manuales ·
--  manuales ↔ bpabot_manuales · BPA_BOT_Manuales en el BPA).
--  Cada fila conserva el MISMO id en los dos proyectos. «origen» dice dónde se
--  cargó; las de origen 'asesor' se suben al BPA y quedan con sincronizado_at.
--  Lo hace la Edge Function «sincronizar-bpa», que llama el job nube
--  «sincronizar_bpa» cada 5 minutos (pg_net). Al BPA se llega solo por su API.
-- ═══════════════════════════════════════════════════════════════════════════
create extension if not exists pg_net;

-- ── origen y estado de sincronización ───────────────────────────────────
alter table public.eprac_cargas
  add column if not exists origen text not null default 'asesor' check (origen in ('asesor','bpa')),
  add column if not exists sincronizado_at timestamptz,
  add column if not exists sync_error text;
alter table public.asesor_abstracto
  add column if not exists origen text not null default 'asesor' check (origen in ('asesor','bpa')),
  add column if not exists sincronizado_at timestamptz,
  add column if not exists sync_error text;

-- ── manuales (los del BPA-BOT y los que se carguen aquí) ────────────────
create table if not exists public.manuales (
  id              uuid primary key default gen_random_uuid(),
  titulo          text not null default '',
  file_name       text not null,
  path            text not null unique,              -- ruta en el bucket «manuales» (la misma que en el BPA)
  mime_type       text,
  size_bytes      bigint,
  subido_por      uuid default auth.uid(),
  subido_nombre   text,
  origen          text not null default 'asesor' check (origen in ('asesor','bpa')),
  sincronizado_at timestamptz,
  sync_error      text,
  created_at      timestamptz not null default now()
);
create index if not exists manuales_fecha_idx on public.manuales (created_at desc);

insert into public.permisos (clave, modulo, nombre, descripcion, sensible, orden) values
  ('manuales.ver',      'Conocimiento', 'Ver manuales',      'Manuales compartidos con el BPA-BOT: listarlos y descargarlos.', false, 36),
  ('manuales.cargar',   'Conocimiento', 'Cargar manuales',   'Subir manuales; también llegan al BPA-BOT.', false, 37),
  ('manuales.eliminar', 'Conocimiento', 'Eliminar manuales', 'Quitar manuales de este proyecto (en el BPA se quitan desde el BPA).', true, 38)
on conflict (clave) do nothing;
insert into public.rol_permisos (rol, permiso) values
  ('lider','manuales.ver'),('lider','manuales.cargar'),
  ('analista','manuales.ver'),('analista','manuales.cargar'),
  ('probador','manuales.ver')
on conflict do nothing;

alter table public.manuales enable row level security;
drop policy if exists manuales_leer on public.manuales;
create policy manuales_leer on public.manuales for select to authenticated using (public.tiene_permiso('manuales.ver') or public.usa_asesor());
drop policy if exists manuales_subir on public.manuales;
create policy manuales_subir on public.manuales for insert to authenticated with check (public.tiene_permiso('manuales.cargar'));
drop policy if exists manuales_borrar on public.manuales;
create policy manuales_borrar on public.manuales for delete to authenticated using (public.tiene_permiso('manuales.eliminar'));

insert into storage.buckets (id, name, public, file_size_limit) values ('manuales', 'manuales', false, 52428800)
on conflict (id) do update set public = false;
drop policy if exists manuales_obj_leer on storage.objects;
create policy manuales_obj_leer on storage.objects for select to authenticated using (bucket_id = 'manuales' and (public.tiene_permiso('manuales.ver') or public.usa_asesor()));
drop policy if exists manuales_obj_subir on storage.objects;
create policy manuales_obj_subir on storage.objects for insert to authenticated with check (bucket_id = 'manuales' and public.tiene_permiso('manuales.cargar'));
drop policy if exists manuales_obj_borrar on storage.objects;
create policy manuales_obj_borrar on storage.objects for delete to authenticated using (bucket_id = 'manuales' and public.tiene_permiso('manuales.eliminar'));

-- ── cursor de la sincronización (lo que ya se trajo del BPA) ────────────
create table if not exists public.sync_bpa (
  tabla    text primary key,          -- eprac_cargas | asesor_abstracto | manuales
  cursor   timestamptz,               -- created_at (en el BPA) de lo último traído
  ultima   timestamptz,
  resumen  jsonb
);
alter table public.sync_bpa enable row level security;
drop policy if exists sync_bpa_leer on public.sync_bpa;
create policy sync_bpa_leer on public.sync_bpa for select to authenticated using (public.tiene_permiso('jobs.ver'));

-- ── job nube: pide la sincronización a la Edge Function ─────────────────
-- La URL y la clave viven en Vault (las guarda scripts/crear_proyecto.mjs --solo secretos).
create or replace function public.job_sincronizar_bpa() returns text
language plpgsql security definer set search_path = public as $$
declare url text; clave text; pid bigint;
begin
  select decrypted_secret into url from vault.decrypted_secrets where name = 'sincronizar_bpa_url';
  select decrypted_secret into clave from vault.decrypted_secrets where name = 'sincronizar_bpa_clave';
  if url is null or clave is null then raise exception 'Faltan sincronizar_bpa_url / sincronizar_bpa_clave en Vault (corre crear_proyecto.mjs --solo secretos).'; end if;
  select net.http_post(url := url, body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-sync-key', clave),
    timeout_milliseconds := 140000) into pid;
  return format('Sincronización solicitada (petición %s): el resultado queda en el historial como «sincronizar_bpa · función».', pid);
end $$;
revoke execute on function public.job_sincronizar_bpa() from public, anon, authenticated;

insert into public.jobs (id, nombre, descripcion, motor, ejecuta, config, limitaciones, orden) values
('sincronizar_bpa', 'Sincronización de archivos con el BPA',
 'Trae del BPA (por su API) la documentación ePRAC, el conocimiento abstracto y los manuales del BPA-BOT que no estén aquí, y sube al BPA lo que se cargó en el asesor.',
 'nube', 'job_sincronizar_bpa', '{"activo":true,"frecuencia":{"tipo":"cada_minutos","minutos":5}}',
 '["Solo agrega: borrar un archivo en un proyecto no lo borra en el otro.", "Lo que llega del BPA entra como «pendiente» y lo procesa la ingesta del asesor (despachador del equipo).", "Cada corrida mueve hasta 25 archivos por sentido y tabla; si hay más, siguen en la próxima."]', 7)
on conflict (id) do nothing;
