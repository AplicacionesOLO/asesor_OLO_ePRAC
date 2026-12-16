// CONOCIMIENTO — la pestaña «Base de conocimiento» del navegador pasa por aquí:
// la llave de la API del BPA nunca llega al navegador. Permiso: conocimiento.ver.
// POST { accion: resumen | buscar | listar | documento | tabla, ... } → se reenvía a la API del BPA,
// y «resumen» suma lo nativo del asesor (cuántos documentos hay de cada tipo).
import { corsHeaders } from "../_shared/cors.ts";
import { admin, json, usuarioDe, exigir, ErrorHttp } from "../_shared/contexto.ts";
import { bpa } from "../_shared/bpa.ts";

const NATIVOS = ["solicitud", "desarrollo", "estandar", "interfaz", "planilla", "consulta", "abstracto"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const u = await usuarioDe(req);
    exigir(u, "conocimiento.ver");
    const a = await req.json().catch(() => ({}));
    if (!["resumen", "buscar", "listar", "documento", "tabla"].includes(a.accion)) return json({ error: "Acción no válida." }, 400);
    if (a.accion === "resumen") {
      const t0 = Date.now();
      const [remoto, ...locales] = await Promise.all([bpa("resumen"), ...NATIVOS.map(t => admin.from("asesor_docs").select("id", { count: "exact", head: true }).eq("tipo", t))]);
      return json({ bpa: remoto, bpa_ms: Date.now() - t0, asesor: Object.fromEntries(NATIVOS.map((t, i) => [t, locales[i].count ?? 0])) });
    }
    const { accion, ...resto } = a;
    return json(await bpa(accion, resto));
  } catch (e) {
    if (e instanceof ErrorHttp) return json({ error: e.message }, e.status);
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
