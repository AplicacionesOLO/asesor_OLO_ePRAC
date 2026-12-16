-- ═════════════════════════════════════════════════════════════════════════
-- Asesor OLO ePRAC · 1. SISTEMA: usuarios, roles, matriz de permisos y auditoría
--
--  · profiles      : una fila por usuario de Supabase Auth (estado + rol)
--  · roles         : columnas de la matriz (admin es fijo y tiene todo)
--  · permisos      : filas de la matriz (catálogo de acciones del sistema)
--  · rol_permisos  : celda marcada = el rol tiene ese permiso
--  · invitaciones  : correos pre-aprobados; al registrarse entran activos con su rol
--  · auditoria     : quién cambió roles, permisos y usuarios
--
-- La regla de oro: TODA política RLS y toda Edge Function pregunta
-- tiene_permiso('clave'). Agregar un permiso = una fila en «permisos».
-- ═════════════════════════════════════════════════════════════════════════
create extension if not exists unaccent with schema extensions;
create extension if not exists pg_cron;

-- ── Roles (columnas de la matriz) ────────────────────────────────────────
create table if not exists public.roles (
  clave        text primary key check (clave ~ '^[a-z][a-z0-9_]{1,30}$'),
  nombre       text not null,
  descripcion  text,
  color        text not null default '#475569',
  es_sistema   boolean not null default false,   -- no se puede borrar
  orden        int not null default 100,
  created_at   timestamptz not null default now()
);

-- ── Permisos (filas de la matriz) ────────────────────────────────────────
create table if not exists public.permisos (
  clave        text primary key,                 -- modulo.accion
  modulo       text not null,
  nombre       text not null,
  descripcion  text,
  sensible     boolean not null default false,   -- se resalta en la matriz
  orden        int not null default 100
);

create table if not exists public.rol_permisos (
  rol      text not null references public.roles(clave) on delete cascade on update cascade,
  permiso  text not null references public.permisos(clave) on delete cascade on update cascade,
  primary key (rol, permiso)
);

-- ── Perfiles ─────────────────────────────────────────────────────────────
create table if not exists public.profiles (
  id             uuid primary key references auth.users(id) on delete cascade,
  email          text not null,
  nombre         text,
  rol            text references public.roles(clave) on update cascade,
  estado         text not null default 'pendiente' check (estado in ('pendiente','activo','deshabilitado')),
  ultimo_acceso  timestamptz,
  created_at     timestamptz not null default now()
);

create table if not exists public.invitaciones (
  email       text primary key check (email = lower(email)),
  rol         text not null references public.roles(clave) on update cascade on delete cascade,
  nota        text,
  creada_por  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  usada_at    timestamptz
);

create table if not exists public.auditoria (
  id          bigserial primary key,
  entidad     text not null,          -- rol | permiso | usuario | invitacion | config
  accion      text not null,
  detalle     jsonb not null default '{}'::jsonb,
  user_id     uuid default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists auditoria_fecha_idx on public.auditoria (created_at desc);

-- ── Funciones de autorización (security definer: no recursan en RLS) ────
create or replace function public.mi_perfil() returns public.profiles
language sql stable security definer set search_path = public as $$
  select * from public.profiles where id = auth.uid();
$$;

create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and estado = 'activo' and rol = 'admin');
$$;

-- ¿El usuario actual tiene el permiso? admin activo: siempre. Llamado sin usuario
-- (clave de servicio, jobs): false — esos caminos no pasan por RLS.
create or replace function public.tiene_permiso(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles pr
    where pr.id = auth.uid() and pr.estado = 'activo'
      and (pr.rol = 'admin' or exists (select 1 from public.rol_permisos rp where rp.rol = pr.rol and rp.permiso = p)));
$$;

-- Lo mismo para un usuario dado (Edge Functions con clave de servicio)
create or replace function public.usuario_tiene_permiso(u uuid, p text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles pr
    where pr.id = u and pr.estado = 'activo'
      and (pr.rol = 'admin' or exists (select 1 from public.rol_permisos rp where rp.rol = pr.rol and rp.permiso = p)));
$$;

create or replace function public.mis_permisos() returns setof text
language sql stable security definer set search_path = public as $$
  select p.clave from public.permisos p, public.profiles pr
  where pr.id = auth.uid() and pr.estado = 'activo'
    and (pr.rol = 'admin' or exists (select 1 from public.rol_permisos rp where rp.rol = pr.rol and rp.permiso = p.clave));
$$;

-- Último acceso (lo llama la app al iniciar sesión)
create or replace function public.registrar_acceso() returns void
language sql security definer set search_path = public as $$
  update public.profiles set ultimo_acceso = now() where id = auth.uid();
$$;

-- ── Alta automática del perfil ───────────────────────────────────────────
-- Si el correo está invitado entra ACTIVO con su rol; si no, queda PENDIENTE
-- (sin rol) hasta que alguien con «usuarios.administrar» lo apruebe.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare inv public.invitaciones;
begin
  select * into inv from public.invitaciones where email = lower(new.email);
  insert into public.profiles (id, email, nombre, rol, estado)
  values (new.id, lower(new.email),
          coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
          inv.rol, case when inv.email is not null then 'activo' else 'pendiente' end)
  on conflict (id) do nothing;
  if inv.email is not null then update public.invitaciones set usada_at = now() where email = inv.email; end if;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- ── Anti-escalada: rol y estado solo los cambia quien administra usuarios ─
create or replace function public.proteger_perfil() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.tiene_permiso('usuarios.administrar') then
    new.rol := old.rol; new.estado := old.estado; new.email := old.email;
  end if;
  -- nadie se quita a sí mismo el último admin activo
  if old.rol = 'admin' and old.estado = 'activo' and (new.rol is distinct from 'admin' or new.estado <> 'activo')
     and not exists (select 1 from public.profiles where rol = 'admin' and estado = 'activo' and id <> old.id) then
    raise exception 'Debe quedar al menos un administrador activo.';
  end if;
  if (new.rol is distinct from old.rol or new.estado is distinct from old.estado) then
    insert into public.auditoria (entidad, accion, detalle)
    values ('usuario', 'cambio', jsonb_build_object('email', old.email, 'rol', jsonb_build_array(old.rol, new.rol), 'estado', jsonb_build_array(old.estado, new.estado)));
  end if;
  return new;
end $$;
drop trigger if exists proteger_perfil on public.profiles;
create trigger proteger_perfil before update on public.profiles for each row execute function public.proteger_perfil();

-- el rol admin no se borra ni se renombra; los de sistema no se borran
create or replace function public.proteger_rol() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.es_sistema then raise exception 'El rol «%» es del sistema y no se puede eliminar.', old.nombre; end if;
    if exists (select 1 from public.profiles where rol = old.clave) then raise exception 'El rol «%» tiene usuarios asignados: cámbialos de rol antes de eliminarlo.', old.nombre; end if;
    insert into public.auditoria (entidad, accion, detalle) values ('rol', 'eliminar', to_jsonb(old));
    return old;
  end if;
  if old.clave = 'admin' and new.clave <> 'admin' then raise exception 'El rol admin no se puede renombrar.'; end if;
  return new;
end $$;
drop trigger if exists proteger_rol on public.roles;
create trigger proteger_rol before update or delete on public.roles for each row execute function public.proteger_rol();

-- celdas de la matriz: el admin no se toca (siempre tiene todo) y todo cambio queda auditado
create or replace function public.auditar_rol_permiso() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.rol, old.rol) = 'admin' then raise exception 'El rol admin tiene todos los permisos siempre.'; end if;
  insert into public.auditoria (entidad, accion, detalle)
  values ('permiso', case tg_op when 'INSERT' then 'conceder' else 'quitar' end,
          jsonb_build_object('rol', coalesce(new.rol, old.rol), 'permiso', coalesce(new.permiso, old.permiso)));
  return coalesce(new, old);
end $$;
drop trigger if exists auditar_rol_permiso on public.rol_permisos;
create trigger auditar_rol_permiso before insert or delete on public.rol_permisos for each row execute function public.auditar_rol_permiso();

-- ── RLS ──────────────────────────────────────────────────────────────────
alter table public.roles enable row level security;
alter table public.permisos enable row level security;
alter table public.rol_permisos enable row level security;
alter table public.profiles enable row level security;
alter table public.invitaciones enable row level security;
alter table public.auditoria enable row level security;

drop policy if exists roles_leer on public.roles;
create policy roles_leer on public.roles for select to authenticated using (true);
drop policy if exists roles_admin on public.roles;
create policy roles_admin on public.roles for all to authenticated using (public.tiene_permiso('roles.administrar')) with check (public.tiene_permiso('roles.administrar'));

drop policy if exists permisos_leer on public.permisos;
create policy permisos_leer on public.permisos for select to authenticated using (true);

drop policy if exists rol_permisos_leer on public.rol_permisos;
create policy rol_permisos_leer on public.rol_permisos for select to authenticated using (true);
drop policy if exists rol_permisos_admin on public.rol_permisos;
create policy rol_permisos_admin on public.rol_permisos for all to authenticated using (public.tiene_permiso('roles.administrar')) with check (public.tiene_permiso('roles.administrar'));

drop policy if exists profiles_propio on public.profiles;
create policy profiles_propio on public.profiles for select to authenticated using (id = auth.uid() or public.tiene_permiso('usuarios.ver') or public.tiene_permiso('usuarios.administrar'));
drop policy if exists profiles_editar on public.profiles;
create policy profiles_editar on public.profiles for update to authenticated using (id = auth.uid() or public.tiene_permiso('usuarios.administrar'));

drop policy if exists invitaciones_admin on public.invitaciones;
create policy invitaciones_admin on public.invitaciones for all to authenticated using (public.tiene_permiso('usuarios.administrar')) with check (public.tiene_permiso('usuarios.administrar'));

drop policy if exists auditoria_leer on public.auditoria;
create policy auditoria_leer on public.auditoria for select to authenticated using (public.tiene_permiso('usuarios.administrar') or public.tiene_permiso('roles.administrar'));

-- ── Datos iniciales: roles ───────────────────────────────────────────────
insert into public.roles (clave, nombre, descripcion, color, es_sistema, orden) values
  ('admin',    'Administrador', 'Todo el sistema, siempre. Gestiona usuarios, roles, permisos, costos y jobs.', '#0f172a', true, 1),
  ('lider',    'Líder de proyecto', 'Usa las dos vistas del asesor, administra la documentación ePRAC y el conocimiento, y ve costos y jobs.', '#7c3aed', true, 2),
  ('analista', 'Analista de cambios', 'Evalúa cambios al WMS con el Asesor de cambios y carga documentación y conocimiento.', '#2563eb', true, 3),
  ('probador', 'Probador QA', 'Prueba interfaces con el Asesor de pruebas (consulta en vivo las bases de QA y PROD).', '#0f766e', true, 4),
  ('consulta', 'Consulta', 'Solo lectura: documentación ePRAC y base de conocimiento.', '#64748b', true, 5)
on conflict (clave) do nothing;

-- ── Datos iniciales: permisos (filas de la matriz) ───────────────────────
insert into public.permisos (clave, modulo, nombre, descripcion, sensible, orden) values
  ('asesor.cambios',                 'Asesor', 'Usar el Asesor de cambios', '¿Se puede hacer este cambio en el WMS? Veredicto, implicaciones y precedentes.', false, 10),
  ('asesor.pruebas',                 'Asesor', 'Usar el Asesor de pruebas', 'Consulta EN VIVO (solo lectura) las bases de eFlow, eIntegra y Torre de Control en QA y PROD.', true, 11),
  ('asesor.voz',                     'Asesor', 'Hablar con el asesor (voz)', 'Conversación de voz en tiempo real. Tiene costo por minuto.', false, 12),
  ('asesor.conversaciones.todas',    'Asesor', 'Ver las conversaciones de todos', 'Sin este permiso cada quien ve solo las suyas.', false, 13),
  ('asesor.conversaciones.eliminar', 'Asesor', 'Eliminar conversaciones', 'También las quita de la memoria del asesor.', true, 14),
  ('eprac.ver',      'Documentación ePRAC', 'Ver la documentación oficial ePRAC', 'Solicitudes de cambio, desarrollos, interfaces y Excel.', false, 20),
  ('eprac.cargar',   'Documentación ePRAC', 'Cargar documentos', 'Word, PDF y Excel: los procesa el job «Documentación ePRAC».', false, 21),
  ('eprac.editar',   'Documentación ePRAC', 'Editar estado y notas de solicitudes', null, false, 22),
  ('eprac.eliminar', 'Documentación ePRAC', 'Eliminar documentos cargados', null, true, 23),
  ('conocimiento.ver', 'Conocimiento', 'Ver la base de conocimiento del BPA', 'Tablas, pantallas, procesos y reglas (vía API del BPA).', false, 30),
  ('abstracto.ver',      'Conocimiento', 'Ver el conocimiento abstracto', 'Correos, chats, capturas y notas del equipo.', false, 31),
  ('abstracto.cargar',   'Conocimiento', 'Cargar conocimiento abstracto', 'La IA lo clasifica (tiene costo).', false, 32),
  ('abstracto.eliminar', 'Conocimiento', 'Eliminar conocimiento abstracto', null, true, 33),
  ('costos.ver',        'Monitor', 'Ver el monitor de costos de IA', null, false, 40),
  ('costos.configurar', 'Monitor', 'Configurar precios y topes de gasto', null, true, 41),
  ('jobs.ver',          'Monitor', 'Ver los jobs programados', null, false, 42),
  ('jobs.ejecutar',     'Monitor', 'Ejecutar un job ahora', null, false, 43),
  ('jobs.configurar',   'Monitor', 'Configurar jobs (activar, frecuencia, topes)', null, true, 44),
  ('usuarios.ver',         'Administración', 'Ver usuarios', null, false, 50),
  ('usuarios.administrar', 'Administración', 'Aprobar, deshabilitar, cambiar rol e invitar usuarios', null, true, 51),
  ('roles.administrar',    'Administración', 'Crear roles y editar la matriz de permisos', null, true, 52)
on conflict (clave) do update set modulo = excluded.modulo, nombre = excluded.nombre, descripcion = excluded.descripcion, sensible = excluded.sensible, orden = excluded.orden;

-- matriz inicial (admin no va: tiene todo siempre)
insert into public.rol_permisos (rol, permiso)
select r, p from (values
  ('lider','asesor.cambios'),('lider','asesor.pruebas'),('lider','asesor.voz'),('lider','asesor.conversaciones.todas'),
  ('lider','eprac.ver'),('lider','eprac.cargar'),('lider','eprac.editar'),('lider','conocimiento.ver'),
  ('lider','abstracto.ver'),('lider','abstracto.cargar'),('lider','costos.ver'),('lider','jobs.ver'),('lider','jobs.ejecutar'),('lider','usuarios.ver'),
  ('analista','asesor.cambios'),('analista','eprac.ver'),('analista','eprac.cargar'),('analista','conocimiento.ver'),('analista','abstracto.ver'),('analista','abstracto.cargar'),
  ('probador','asesor.pruebas'),('probador','eprac.ver'),('probador','conocimiento.ver'),('probador','abstracto.ver'),
  ('consulta','eprac.ver'),('consulta','conocimiento.ver'),('consulta','abstracto.ver')
) as v(r, p)
on conflict do nothing;
