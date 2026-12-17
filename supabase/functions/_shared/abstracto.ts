// Publica una pieza de conocimiento abstracto ya procesada en asesor_docs (tipo
// «abstracto») para que el asesor la use. Lo usan asesor-abstracto (al procesar)
// y sincronizar-bpa (cuando la pieza llega del BPA ya procesada: no se reprocesa).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

// deno-lint-ignore no-explicit-any
export async function publicarAbstracto(supa: SupabaseClient, id: string, r: Record<string, any>) {
  const e = (r.entidades ?? {}) as Record<string, string[]>;
  const lista = (x: unknown) => (Array.isArray(x) ? x : []) as unknown[];
  const doc = [
    `Conocimiento abstracto (${r.fuente}, ${r.categoria}, confianza ${r.confianza})${r.fecha_evento ? ` · fecha ${r.fecha_evento}` : ""}. Es evidencia informal: contrastar con fuentes formales.`,
    `Resumen: ${r.resumen}`, `Interpretación: ${r.interpretacion}`,
    lista(r.hechos).length && `Hechos:\n- ${lista(r.hechos).join("\n- ")}`,
    lista(r.decisiones).length && `Decisiones:\n- ${lista(r.decisiones).join("\n- ")}`,
    lista(r.pendientes).length && `Pendientes:\n- ${(lista(r.pendientes) as { que: string; responsable: string | null }[]).map(p => `${p.que}${p.responsable ? ` (${p.responsable})` : ""}`).join("\n- ")}`,
    `Relacionado con: ${Object.entries(e).filter(([, v]) => Array.isArray(v) && v.length).map(([k, v]) => `${k}: ${v.join(", ")}`).join(" · ") || "—"}`,
    r.texto_extraido && `Texto extraído:\n${String(r.texto_extraido).slice(0, 8000)}`,
  ].filter(Boolean).join("\n");
  const { error } = await supa.from("asesor_docs").upsert({ id: `abstracto:${id}`, tipo: "abstracto", ref: id, titulo: `Conocimiento abstracto · ${r.titulo}`, texto: doc,
    meta: { categoria: r.categoria, fuente: r.fuente, fecha: r.fecha_evento, confianza: r.confianza, entidades: e } });
  if (error) throw new Error(`publicar en la base de conocimiento: ${error.message}`);
}
