// Cliente de la API de conocimiento del BPA (función api-conocimiento del
// proyecto BPA_OLO). El BPA es la fuente de verdad de la base de conocimiento:
// estructura real de las tablas, pantallas, procesos, reglas, contexto y AppOLO.
// Secretos: BPA_API_URL y BPA_API_KEY.
const URL_BPA = Deno.env.get("BPA_API_URL") ?? "";
const CLAVE = Deno.env.get("BPA_API_KEY") ?? "";

export const TIPOS_BPA = ["tabla", "pantalla_wms", "pantalla_hh", "pantalla_wmh", "pantalla_sorter", "pantalla_softland", "appolo", "proceso", "regla", "contexto"];
export const esDocBpa = (id: string) => TIPOS_BPA.includes(String(id).split(":")[0]);

// deno-lint-ignore no-explicit-any
export async function bpa(accion: string, args: Record<string, unknown> = {}, ms = 15000): Promise<any> {
  if (!URL_BPA || !CLAVE) return { error: "La conexión con el BPA no está configurada (BPA_API_URL / BPA_API_KEY)." };
  try {
    const r = await fetch(URL_BPA, { method: "POST", headers: { "x-api-key": CLAVE, "Content-Type": "application/json" },
      body: JSON.stringify({ accion, ...args }), signal: AbortSignal.timeout(ms) });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) return { error: `BPA ${r.status}: ${b?.error ?? "sin respuesta"}` };
    return b;
  } catch (e) {
    return { error: `No se pudo consultar el BPA: ${(e as Error).message}` };
  }
}
