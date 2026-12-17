-- ═══════════════════════════════════════════════════════════════════════════
-- Valoraciones de las respuestas del asesor (botón de corrección)
-- Cada usuario marca una respuesta como útil o no y, si quiere, dice qué estuvo
-- mal o qué faltó. Ese comentario se vuelve conocimiento (asesor_docs, tipo
-- «correccion») que el asesor consulta antes de responder: así no repite el error.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.asesor_docs drop constraint if exists asesor_docs_tipo_check;
alter table public.asesor_docs add constraint asesor_docs_tipo_check
  check (tipo in ('solicitud','desarrollo','estandar','interfaz','planilla','consulta','abstracto','contexto','correccion'));

create table if not exists public.asesor_valoraciones (
  id           bigserial primary key,
  consulta_id  bigint not null references public.asesor_consultas(id) on delete cascade,
  user_id      uuid not null default auth.uid(),
  usuario      text,
  util         boolean not null,
  comentario   text check (comentario is null or char_length(comentario) <= 4000),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (consulta_id, user_id)
);
create index if not exists asesor_valoraciones_consulta_idx on public.asesor_valoraciones (consulta_id);

alter table public.asesor_valoraciones enable row level security;
drop policy if exists valoraciones_leer on public.asesor_valoraciones;
create policy valoraciones_leer on public.asesor_valoraciones for select to authenticated using (public.usa_asesor());
drop policy if exists valoraciones_crear on public.asesor_valoraciones;
create policy valoraciones_crear on public.asesor_valoraciones for insert to authenticated with check (public.usa_asesor() and user_id = auth.uid());
drop policy if exists valoraciones_editar on public.asesor_valoraciones;
create policy valoraciones_editar on public.asesor_valoraciones for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists valoraciones_borrar on public.asesor_valoraciones;
create policy valoraciones_borrar on public.asesor_valoraciones for delete to authenticated using (user_id = auth.uid());

-- La valoración con comentario → documento «correccion» en la base de conocimiento del asesor
create or replace function public.asesor_valoracion_a_conocimiento()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v public.asesor_valoraciones;
  c public.asesor_consultas;
  doc_id text;
begin
  v := coalesce(new, old);
  doc_id := 'correccion:' || v.consulta_id || ':' || v.user_id;
  if tg_op = 'DELETE' or nullif(btrim(coalesce(new.comentario, '')), '') is null then
    delete from public.asesor_docs where id = doc_id;
    return null;
  end if;
  select * into c from public.asesor_consultas where id = new.consulta_id;
  if not found then return null; end if;
  insert into public.asesor_docs (id, tipo, ref, titulo, texto, meta, updated_at)
  values (doc_id, 'correccion', new.consulta_id::text,
    'Corrección del equipo · ' || left(c.pregunta, 140),
    concat_ws(E'\n',
      'Vista: ' || case c.modo when 'pruebas' then 'Asesor de pruebas' else 'Asesor de cambios' end,
      'El equipo marcó la respuesta como ' || case when new.util then 'ÚTIL' else 'INCORRECTA O INCOMPLETA' end
        || ' (' || coalesce(new.usuario, 'un usuario') || ', ' || to_char(new.updated_at at time zone 'America/Costa_Rica', 'YYYY-MM-DD') || ').',
      'Pregunta: ' || c.pregunta,
      'Lo que respondió el asesor: ' || coalesce(c.respuesta->>'veredicto', '—') || ' · ' || coalesce(c.respuesta->>'resumen', '—'),
      nullif('Recomendación del asesor: ' || coalesce(c.respuesta->>'recomendacion', ''), 'Recomendación del asesor: '),
      'CORRECCIÓN / COMENTARIO DEL EQUIPO: ' || new.comentario),
    jsonb_build_object('consulta_id', new.consulta_id, 'util', new.util, 'usuario', new.usuario, 'modo', c.modo,
      'fecha', to_char(new.updated_at at time zone 'America/Costa_Rica', 'YYYY-MM-DD')),
    now())
  on conflict (id) do update set titulo = excluded.titulo, texto = excluded.texto, meta = excluded.meta, updated_at = now();
  return null;
end $$;

create or replace function public.asesor_valoracion_tocar() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

drop trigger if exists asesor_valoraciones_tocar on public.asesor_valoraciones;
create trigger asesor_valoraciones_tocar before update on public.asesor_valoraciones
  for each row execute function public.asesor_valoracion_tocar();
drop trigger if exists asesor_valoraciones_conocimiento on public.asesor_valoraciones;
create trigger asesor_valoraciones_conocimiento after insert or update or delete on public.asesor_valoraciones
  for each row execute function public.asesor_valoracion_a_conocimiento();
