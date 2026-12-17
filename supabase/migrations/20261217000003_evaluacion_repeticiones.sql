-- Repeticiones en las evaluaciones del banco de casos: el mismo caso puede acertar en una corrida y
-- fallar en otra, así que cada caso se puede analizar varias veces para medir la CONSISTENCIA.
alter table public.asesor_evaluaciones add column if not exists repeticiones int not null default 1 check (repeticiones between 1 and 5);
alter table public.asesor_evaluacion_resultados add column if not exists intento int not null default 1;
alter table public.asesor_evaluacion_resultados drop constraint if exists asesor_evaluacion_resultados_evaluacion_id_caso_id_key;
create unique index if not exists asesor_eval_resultados_unico on public.asesor_evaluacion_resultados (evaluacion_id, caso_id, intento);
