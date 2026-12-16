// API DEL ASESOR (para el BPA y otros sistemas de OLO): expone en SOLO LECTURA
// lo nativo de este proyecto — documentación oficial ePRAC (solicitudes de
// cambio, desarrollos, interfaces, Excel), conocimiento abstracto y el resumen
// de las conversaciones con el asesor.
// Autenticación: encabezado «x-api-key» = secreto ASESOR_API_KEY (verify_jwt = false).
// POST { accion, ... }:
//   buscar      { consulta, tipos?, lim? }  → documentos con fragmento
//   documento   { id, desde? }              → texto por tramos de 14 000 caracteres
//   solicitudes { filtro?, estado? }        → catálogo de solicitudes de cambio a ePRAC
//   solicitud   { id }                      → detalle de una solicitud
//   resumen     {}                          → cuántos documentos hay de cada tipo
import { createClient } from "npm:@supabase/supabase-js@2";

const CLAVE = Deno.env.get("ASESOR_API_KEY") ?? "";
const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const TIPOS = ["solicitud", "desarrollo", "estandar", "interfaz", "planilla", "consulta", "abstracto"];
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "x-api-key, content-type" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
function igual(a: string, b: string) {
  if (!a || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (!CLAVE || !igual(req.headers.get("x-api-key") ?? "", CLAVE)) return json({ error: "No autorizado." }, 401);
  try {
    const a = await req.json().catch(() => ({}));
    if (a.accion === "buscar") {
      const tipos = Array.isArray(a.tipos) ? a.tipos.filter((t: string) => TIPOS.includes(t)) : TIPOS;
      const { data, error } = await supa.rpc("asesor_buscar", { q: String(a.consulta ?? ""), tipos, lim: Math.min(25, Number(a.lim) || 8) });
      return error ? json({ error: error.message }, 500) : json(data ?? []);
    }
    if (a.accion === "documento") {
      const { data } = await supa.from("asesor_docs").select("id,tipo,titulo,texto,meta,updated_at").eq("id", String(a.id ?? "")).maybeSingle();
      if (!data) return json({ error: "No existe ese documento." }, 404);
      const t = String(data.texto), desde = Math.max(0, Number(a.desde) || 0), hasta = desde + 14000;
      return json({ ...data, texto: t.slice(desde, hasta), total_caracteres: t.length, siguiente: hasta < t.length ? hasta : null });
    }
    if (a.accion === "solicitudes") {
      let q = supa.from("solicitudes_cambio").select("id,titulo,modulo,fecha,estado,verificado,proforma,numero_eprac,origen,cliente,compania,prioridad").order("fecha", { ascending: false, nullsFirst: false }).limit(500);
      if (a.estado) q = q.eq("estado", String(a.estado));
      if (a.filtro) { const f = String(a.filtro).replace(/[%,()]/g, ""); q = q.or(`titulo.ilike.%${f}%,modulo.ilike.%${f}%`); }
      const { data } = await q; return json(data ?? []);
    }
    if (a.accion === "solicitud") {
      const { data } = await supa.from("solicitudes_cambio").select("*").eq("id", String(a.id ?? "")).maybeSingle();
      return data ? json(data) : json({ error: "No existe esa solicitud." }, 404);
    }
    if (a.accion === "resumen") {
      const out: Record<string, number> = {};
      await Promise.all(TIPOS.map(async t => { const { count } = await supa.from("asesor_docs").select("id", { count: "exact", head: true }).eq("tipo", t); out[t] = count ?? 0; }));
      return json({ tipos: out, fuente: "Asesor OLO ePRAC" });
    }
    return json({ error: "Acción no válida: buscar | documento | solicitudes | solicitud | resumen." }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
