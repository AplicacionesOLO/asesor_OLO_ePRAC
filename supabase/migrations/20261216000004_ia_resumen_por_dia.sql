-- ia_resumen: «por día» agrupaba por el objeto JSON que contiene sum() → error
-- «aggregate functions are not allowed in GROUP BY». Se agrupa por día y función primero.
create or replace function public.ia_resumen(p_desde timestamptz, p_hasta timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.tiene_permiso('costos.ver') then raise exception 'Sin permiso para ver costos.'; end if;
  return jsonb_build_object(
    'total', (select jsonb_build_object('costo', coalesce(sum(costo_usd),0), 'llamadas', count(*), 'entrada', coalesce(sum(tokens_entrada),0), 'salida', coalesce(sum(tokens_salida),0), 'cache', coalesce(sum(tokens_cache),0))
              from public.ia_uso where created_at >= p_desde and created_at < p_hasta),
    'por_dia', (select coalesce(jsonb_agg(jsonb_build_object('dia', dia, 'funcion', funcion, 'costo', c, 'llamadas', n) order by dia), '[]') from (
                  select to_char(created_at at time zone 'America/Costa_Rica', 'YYYY-MM-DD') dia, funcion, sum(costo_usd) c, count(*) n
                  from public.ia_uso where created_at >= p_desde and created_at < p_hasta group by 1, 2) s),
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
