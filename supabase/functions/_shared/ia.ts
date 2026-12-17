// IA: llamada a OpenAI (Responses API), control de topes y registro de CADA
// llamada en ia_uso con su costo (Monitor › Costos de IA). Secreto OPENAI_API_KEY.
import { admin } from "./contexto.ts";

export const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY") ?? "";

/** Modelo del asesor: el configurado en Monitor › Costos (ia_config) o, si no, ASESOR_MODEL. */
export async function modeloAsesor(): Promise<string> {
  const { data } = await admin.from("ia_config").select("modelo_asesor").eq("id", 1).maybeSingle();
  return data?.modelo_asesor || Deno.env.get("ASESOR_MODEL") || "gpt-5.5";
}

/** ¿Hay presupuesto? { ok, motivo, gastado_mes, tope_mes, ... } */
export async function puedeGastar(userId: string | null) {
  const { data } = await admin.rpc("ia_puede_gastar", { p_user: userId });
  return (data ?? { ok: true }) as { ok: boolean; motivo?: string; gastado_mes?: number; tope_mes?: number };
}

export type Consumo = { entrada: number; cache: number; salida: number };
export const sumar = (c: Consumo, usage: Record<string, unknown> | undefined) => {
  // deno-lint-ignore no-explicit-any
  const u = (usage ?? {}) as any;
  c.entrada += u.input_tokens ?? 0; c.salida += u.output_tokens ?? 0; c.cache += u.input_tokens_details?.cached_tokens ?? 0;
};

export async function costo(modelo: string, c: Consumo): Promise<number> {
  const { data } = await admin.rpc("ia_costo", { p_modelo: modelo, p_entrada: c.entrada, p_cache: c.cache, p_salida: c.salida });
  return Number(data ?? 0);
}

/** Registra una llamada (o una conversación) en ia_uso; devuelve su costo. */
export async function registrarUso(r: { funcion: string; modelo: string; userId?: string | null; usuario?: string | null; conversacion?: string | null;
  consultaId?: number | null; consumo: Consumo; duracionMs?: number; estado?: string; detalle?: Record<string, unknown> }) {
  const c = await costo(r.modelo, r.consumo);
  await admin.from("ia_uso").insert({ funcion: r.funcion, modelo: r.modelo, user_id: r.userId ?? null, usuario: r.usuario ?? null, conversacion: r.conversacion ?? null,
    consulta_id: r.consultaId ?? null, tokens_entrada: r.consumo.entrada, tokens_cache: r.consumo.cache, tokens_salida: r.consumo.salida,
    costo_usd: c, duracion_ms: r.duracionMs ?? null, estado: r.estado ?? "ok", detalle: r.detalle ?? {} });
  return c;
}

/** Una vuelta de la Responses API. */
// deno-lint-ignore no-explicit-any
export async function responder(cuerpo: Record<string, unknown>): Promise<{ ok: boolean; status: number; b: any }> {
  const r = await fetch("https://api.openai.com/v1/responses", { method: "POST",
    headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) console.error(`OpenAI ${r.status} · modelo ${cuerpo.model} · ${b?.error?.code ?? ""} · ${String(b?.error?.message ?? "").slice(0, 400)}`);
  return { ok: r.ok, status: r.status, b };
}

/** Estado de una respuesta creada con background: true (queued | in_progress | completed | failed | cancelled | incomplete). */
// deno-lint-ignore no-explicit-any
export async function leerRespuesta(id: string): Promise<{ ok: boolean; status: number; b: any }> {
  const r = await fetch(`https://api.openai.com/v1/responses/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${OPENAI_API_KEY}` } });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) console.error(`OpenAI ${r.status} al leer ${id} · ${String(b?.error?.message ?? "").slice(0, 300)}`);
  return { ok: r.ok, status: r.status, b };
}

export const mensajeErrorOpenAI = (status: number, b: { error?: { message?: string } }) => status === 401
  ? "La clave de OpenAI no es válida (se venció, se revocó o se cambió). Un administrador debe actualizar el secreto OPENAI_API_KEY del proyecto."
  : `OpenAI: ${b?.error?.message ?? status}`;

// deno-lint-ignore no-explicit-any
export const textoSalida = (b: any) => (b.output ?? []).flatMap((o: { type: string; content?: { type: string; text?: string }[] }) =>
  o.type === "message" ? (o.content ?? []).filter(c => c.type === "output_text").map(c => c.text) : []).join("");
