// ═══════════════════════════════════════════════════════════════════════════
// SINCRONIZAR-BPA — comparte los archivos con el BPA en los dos sentidos.
//  · Trae: lo que el BPA tiene y aquí no (mismo id) → lo descarga con una URL
//    firmada, lo guarda en el bucket local y crea la fila con origen 'bpa'.
//  · Sube: lo cargado aquí (origen 'asesor', sin sincronizado_at) → el BPA
//    registra la fila y devuelve una URL firmada para subir el archivo.
//  Al BPA se llega solo por su API (_shared/bpa.ts, acciones archivo*).
//  La llama el job nube «sincronizar_bpa» (pg_net) con el encabezado x-sync-key
//  = secreto SINCRONIZAR_BPA_CLAVE. Deja su resultado en job_runs.
//  Presupuesto: 80 s (límite de Supabase: 150 s); lo que falte sigue en la próxima.
// ═══════════════════════════════════════════════════════════════════════════
import { admin, json } from "../_shared/contexto.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { bpa } from "../_shared/bpa.ts";
import { publicarAbstracto } from "../_shared/abstracto.ts";

const CLAVE = Deno.env.get("SINCRONIZAR_BPA_CLAVE") ?? "";
const PRESUPUESTO_MS = 80_000, POR_CORRIDA = 25;
type Fila = Record<string, unknown>;

const TABLAS: { local: string; bpa: string; bucket: string; ruta: string; desdeBpa: (f: Fila) => Fila; haciaBpa: (f: Fila) => Fila }[] = [
  { local: "eprac_cargas", bpa: "eprac_cargas", bucket: "eprac-docs", ruta: "path",
    desdeBpa: f => ({ id: f.id, nombre: f.nombre, path: f.path, tamano: f.tamano, tipo: f.tipo, subido_nombre: f.subido_nombre ? `${f.subido_nombre} (BPA)` : "BPA", estado: "pendiente", created_at: f.created_at }),
    haciaBpa: f => ({ id: f.id, nombre: f.nombre, path: f.path, tamano: f.tamano, tipo: f.tipo, subido_nombre: f.subido_nombre ? `${f.subido_nombre} (Asesor)` : "Asesor" }) },
  { local: "asesor_abstracto", bpa: "asesor_abstracto", bucket: "asesor-abstracto", ruta: "archivo_path",
    desdeBpa: f => ({ id: f.id, titulo: f.titulo, fuente: f.fuente ?? "nota", contenido: f.contenido, archivo_path: f.archivo_path, archivo_nombre: f.archivo_nombre, mime: f.mime, created_at: f.created_at, ...resultadoAbstracto(f) }),
    haciaBpa: f => ({ id: f.id, titulo: f.titulo, fuente: f.fuente, contenido: f.contenido, archivo_path: f.archivo_path, archivo_nombre: f.archivo_nombre, mime: f.mime,
      estado: f.estado, categoria: f.categoria, resultado: f.resultado, modelo: f.modelo, procesado_at: f.procesado_at }) },
  { local: "manuales", bpa: "bpabot_manuales", bucket: "manuales", ruta: "path",
    desdeBpa: f => ({ id: f.id, titulo: f.titulo ?? "", file_name: f.file_name, path: f.path, mime_type: f.mime_type, size_bytes: f.size_bytes, subido_nombre: "BPA-BOT", created_at: f.created_at }),
    haciaBpa: f => ({ id: f.id, titulo: f.titulo, file_name: f.file_name, path: f.path, mime_type: f.mime_type, size_bytes: f.size_bytes }) },
];

// Llamada al BPA con pausa entre llamadas y un reintento si Supabase limita la tasa
// entre funciones («Rate limit exceeded … Retry after N ms»).
let ultimaLlamada = 0;
// deno-lint-ignore no-explicit-any
async function api(accion: string, args: Record<string, unknown>, ms: number, queda: () => number): Promise<any> {
  for (let intento = 0; ; intento++) {
    const espera = 400 - (Date.now() - ultimaLlamada);
    if (espera > 0) await new Promise(r => setTimeout(r, espera));
    ultimaLlamada = Date.now();
    const r = await bpa(accion, args, ms);
    const m = String(r?.error ?? "").match(/Rate limit exceeded.*?Retry after (\d+)ms/i);
    if (!m || intento > 0) return r;
    const pausa = Math.min(Number(m[1]) + 500, 40_000);
    if (queda() - pausa < 20_000) return r;
    await new Promise(res => setTimeout(res, pausa));
  }
}

// Una pieza de conocimiento abstracto que el BPA ya procesó llega lista (no se gasta IA otra vez)
const resultadoAbstracto = (f: Fila): Fila => f.estado === "listo" && f.resultado
  ? { estado: "listo", categoria: f.categoria, resultado: f.resultado, modelo: f.modelo, procesado_at: f.procesado_at, error: null }
  : { estado: "pendiente" };

function igual(a: string, b: string) {
  if (!a || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (!CLAVE || !igual(req.headers.get("x-sync-key") ?? "", CLAVE)) return json({ error: "No autorizado." }, 401);

  const t0 = Date.now(), inicio = new Date().toISOString();
  const queda = () => PRESUPUESTO_MS - (Date.now() - t0);
  const resumen: Record<string, { traidos: number; subidos: number; completados?: number; errores: string[] }> = {};

  for (const t of TABLAS) {
    const r: { traidos: number; subidos: number; completados?: number; errores: string[] } = resumen[t.local] = { traidos: 0, subidos: 0, errores: [] };

    // ── 1. traer del BPA ──
    const { data: est } = await admin.from("sync_bpa").select("cursor").eq("tabla", t.local).maybeSingle();
    const desde = est?.cursor ? new Date(new Date(est.cursor).getTime() - 10 * 60_000).toISOString() : "1970-01-01T00:00:00Z";
    const lista = await api("archivos_listar", { tabla: t.bpa, desde, lim: 200 }, 20_000, queda);
    if (lista?.error) { r.errores.push(`listar en el BPA: ${lista.error}`); }
    else {
      const filas = (lista.filas ?? []) as Fila[];
      const ids = filas.map(f => String(f.id));
      const { data: ya } = ids.length ? await admin.from(t.local).select("id").in("id", ids) : { data: [] };
      const existentes = new Set((ya ?? []).map((x: { id: string }) => x.id));
      if (t.local === "asesor_abstracto") {
        const listos = filas.filter(f => existentes.has(String(f.id)) && f.estado === "listo" && f.resultado);
        const { data: loc } = listos.length ? await admin.from(t.local).select("id").in("id", listos.map(f => String(f.id))).eq("origen", "bpa").neq("estado", "listo") : { data: [] };
        for (const { id } of (loc ?? []) as { id: string }[]) {
          const f = listos.find(x => x.id === id)!;
          try { await admin.from(t.local).update(resultadoAbstracto(f)).eq("id", id); await publicarAbstracto(admin, id, f.resultado as Fila); r.completados = (r.completados ?? 0) + 1; }
          catch (e) { r.errores.push(`${id}: ${(e as Error).message}`); }
        }
      }
      let cursor: string | null = est?.cursor ?? null, bloqueado = false;
      for (const f of filas) {
        if (existentes.has(String(f.id))) { if (!bloqueado) cursor = String(f.created_at); continue; }
        if (r.traidos >= POR_CORRIDA || queda() < 15_000) break;
        try {
          const ruta = f[t.ruta] ? String(f[t.ruta]) : null;
          if (ruta) {
            const u = await api("archivo_url", { tabla: t.bpa, id: f.id }, 15_000, queda);
            if (u?.error || !u?.url) throw new Error(`URL de descarga: ${u?.error ?? "sin URL"}`);
            const d = await fetch(u.url, { signal: AbortSignal.timeout(30_000) });
            if (!d.ok) throw new Error(`descarga ${d.status}`);
            const tipo = d.headers.get("content-type") ?? "application/octet-stream";
            const { error } = await admin.storage.from(t.bucket).upload(ruta, await d.arrayBuffer(), { contentType: tipo, upsert: true });
            if (error) throw new Error(`guardar archivo: ${error.message}`);
          }
          const { error } = await admin.from(t.local).insert({ ...t.desdeBpa(f), origen: "bpa", sincronizado_at: new Date().toISOString() });
          if (error) throw new Error(`registrar: ${error.message}`);
          if (t.local === "asesor_abstracto" && f.estado === "listo" && f.resultado) await publicarAbstracto(admin, String(f.id), f.resultado as Fila);
          r.traidos++;
          if (!bloqueado) cursor = String(f.created_at);
        } catch (e) {
          r.errores.push(`${f[t.ruta] ?? f.id}: ${(e as Error).message}`);
          bloqueado = true;            // el cursor no pasa de aquí: se reintenta en la próxima corrida
        }
      }
      await admin.from("sync_bpa").upsert({ tabla: t.local, cursor, ultima: new Date().toISOString(), resumen: r });
    }

    // ── 2. subir al BPA lo cargado aquí ──
    const { data: pendientes } = await admin.from(t.local).select("*").eq("origen", "asesor").is("sincronizado_at", null).order("created_at").limit(POR_CORRIDA);
    for (const f of (pendientes ?? []) as Fila[]) {
      if (queda() < 15_000) break;
      try {
        const c = await api("archivo_crear", { tabla: t.bpa, fila: t.haciaBpa(f) }, 20_000, queda);
        if (c?.error) throw new Error(c.error);
        const ruta = f[t.ruta] ? String(f[t.ruta]) : null;
        if (ruta && c.url_subida) {
          const { data: blob, error } = await admin.storage.from(t.bucket).download(ruta);
          if (error || !blob) throw new Error(`leer archivo local: ${error?.message ?? "no está"}`);
          const up = await fetch(c.url_subida, { method: "PUT", body: await blob.arrayBuffer(), signal: AbortSignal.timeout(30_000),
            headers: { "Content-Type": blob.type || "application/octet-stream", "x-upsert": "true", "cache-control": "3600" } });
          if (!up.ok) throw new Error(`subir al BPA ${up.status}: ${(await up.text()).slice(0, 200)}`);
        }
        const ok = await api("archivo_confirmar", { tabla: t.bpa, id: f.id }, 60_000, queda);
        if (ok?.error) throw new Error(`confirmar: ${ok.error}`);
        await admin.from(t.local).update({ sincronizado_at: new Date().toISOString(), sync_error: null }).eq("id", f.id);
        r.subidos++;
      } catch (e) {
        const m = (e as Error).message.slice(0, 500);
        await admin.from(t.local).update({ sync_error: m }).eq("id", f.id);
        r.errores.push(`${f[t.ruta] ?? f.id}: ${m}`);
      }
    }
  }

  const errores = Object.values(resumen).reduce((n, r) => n + r.errores.length, 0);
  const texto = Object.entries(resumen).map(([k, r]) => `${k}: ${r.traidos} traídos, ${r.subidos} subidos${r.completados ? `, ${r.completados} con su análisis del BPA` : ""}${r.errores.length ? `, ${r.errores.length} con error` : ""}`).join(" · ");
  await admin.from("job_runs").insert({ job_id: "sincronizar_bpa", inicio, fin: new Date().toISOString(), duracion_ms: Date.now() - t0,
    estado: errores ? "error" : "ok", disparo: "función", mensaje: texto.slice(0, 500), detalle: resumen });
  return json({ ok: !errores, resumen });
});
