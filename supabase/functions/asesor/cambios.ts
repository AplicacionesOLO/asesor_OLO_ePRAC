// Vista «Asesor de cambios»: ficha de la solicitud (países que afecta), acceso en vivo a
// las bases de esos países por el puente de datos (para comparar QA y producción) y la
// generación del documento «Solicitud de cambio» con lo conversado.

// ── Ficha: a qué países afecta la solicitud ─────────────────────────────────
export const PAISES = ["Costa Rica", "Venezuela", "Colombia"] as const;
export type FichaCambios = { paises: string[] };

export function normalizarFichaCambios(x: unknown): FichaCambios | null {
  if (!x || typeof x !== "object") return null;
  const p = (x as Record<string, unknown>).paises;
  const paises = Array.isArray(p) ? PAISES.filter(n => p.includes(n)) : [];
  return paises.length ? { paises: [...paises] } : null;
}

// Bases que el puente puede leer en cada país (worker/puente.js → BASES)
const BASES_PAIS: Record<string, string> = {
  "Costa Rica": `COSTA RICA (EPA, COFERSA, MAYOREO, OLO):
  · PROD (instancia eflow-prod-cr): EFLOW_OLO (núcleo de eFlow: tablas, parámetros y reglas reales), EINTEGRA_EPA, EINTEGRA_COFERSA, EINTEGRA_MAYOREO (interfaces), EFLOW_WMH (Torre de Control), EFLOW_HISTORY.
  · QA (instancia eflow-qa-cr): QA_SAP_EFLOW (interfaces EPA/SAP), QA_MAYOREO_EFLOW, EFLOW_WMH. El núcleo de eFlow de QA (QA_EFLOW_OLO) NO es legible por el puente: para el núcleo, compara con la estructura de las bases de interfaz de QA o dilo como no verificado.`,
  "Venezuela": `VENEZUELA (Beval, Febeca, Sillaca; mismo producto eFlow con diferencias puntuales):
  · PROD (instancia eflow-prod-ve): EFLOW_BEVAL, EFLOW_FEBECA, EFLOW_SILLACA (núcleos de eFlow por compañía), EINTEGRA_CONFIG_MAYOREO, WMH (Torre de Control), WMS_WAREHOUSE, EFLOW_HISTORY.
  · QA (instancia eflow-qa-ve): EINTEGRA_EPA, WMH, WMS_WAREHOUSE, EFLOW_HISTORY. Los núcleos de eFlow de QA (EFLOW_BEVAL, EFLOW_FEBECA) NO son legibles por el puente.
  · Softland de Venezuela todavía no se puede leer.`,
  "Colombia": `COLOMBIA: no hay bases conectadas al puente. Responde con el conocimiento del producto (eFlow es el mismo) y la documentación; marca todo lo de Colombia como no verificado en las bases y di qué habría que confirmar con ePRAC o con el equipo de Colombia.`,
};

export function instruccionesFichaCambios(f: FichaCambios) {
  return `

FICHA DE LA SOLICITUD (la llenó quien consulta al iniciar; vale para toda la conversación):
- Países que afecta: ${f.paises.join(", ")}

Bases de esos países, EN VIVO y en solo lectura por el puente de datos (consulta_sql; estado_puente dice si está encendido):
${f.paises.map(p => BASES_PAIS[p]).join("\n")}

Cómo usarlas:
- Ya sabes qué bases tocar: verifica en ELLAS lo que decide el cambio, no solo en la documentación. Ejemplos: si existe la columna o tabla (SELECT … FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = '…'), el valor real de un parámetro o regla, cuántos registros o compañías/almacenes usan una configuración, si un campo viene lleno.
- SIEMPRE compara QA y PRODUCCIÓN de cada país: a veces son distintos (estructura, versión, parámetros, datos maestros). Llena «por_ambiente» con una fila por país y ambiente (QA y PROD) diciendo cómo afecta el cambio allí, la evidencia (base, tabla, columna, valor) y si lo verificaste. Si un ambiente no es legible, dilo y marca verificado = false. Si QA y PROD difieren, dilo explícitamente en el resumen: un cambio probado en QA puede comportarse distinto en PROD.
- Si es más de un país, señala las diferencias entre países (compañías, configuración, versión).
- consulta_sql: solo SELECT, con WHERE y TOP, WITH (NOLOCK); nunca recorras tablas enteras.
- Después de investigar, da la respuesta completa como siempre (veredicto, implicaciones, qué afecta, precedentes, recomendación).`;
}

export const HERRAMIENTAS_BD_CAMBIOS = [
  { type: "function", name: "estado_puente", description: "Dice si el puente de datos (el acceso en vivo a las bases de QA y PROD) está encendido y desde cuándo.",
    parameters: { type: "object", additionalProperties: false, required: [], properties: {} }, strict: true },
  { type: "function", name: "consulta_sql", description: "Ejecuta UN SELECT de solo lectura en una base de QA o PROD de Costa Rica o Venezuela (máximo 200 filas, 25 s): estructura real (INFORMATION_SCHEMA), parámetros y reglas, conteos, datos de configuración. Siempre con WHERE, TOP y WITH (NOLOCK).",
    parameters: { type: "object", additionalProperties: false, required: ["instancia", "base", "sql", "para_que"], properties: {
      instancia: { type: "string", enum: ["eflow-prod-cr", "eflow-qa-cr", "eflow-prod-ve", "eflow-qa-ve"] },
      base: { type: "string", enum: ["EFLOW_OLO", "EINTEGRA_EPA", "EINTEGRA_COFERSA", "EINTEGRA_MAYOREO", "EFLOW_WMH", "EFLOW_HISTORY", "QA_SAP_EFLOW", "QA_MAYOREO_EFLOW",
        "EFLOW_BEVAL", "EFLOW_FEBECA", "EFLOW_SILLACA", "EINTEGRA_CONFIG_MAYOREO", "WMH", "WMS_WAREHOUSE"] },
      sql: { type: "string" }, para_que: { type: "string", description: "Qué quieres comprobar con esta consulta (queda en el registro)" } } }, strict: true },
];

// ── Documento «Solicitud de cambio» (machote de ePRAC) ──────────────────────
export const INSTRUCCIONES_SOLICITUD = `Redactas la SOLICITUD DE CAMBIO que OLO Logistics le envía a ePRAC (fabricante del WMS eFlow), a partir de la conversación con el asesor de cambios que se te da. Usa lo que se concluyó (incluidas las diferencias entre QA y producción y entre países), no inventes datos que no estén en la conversación.
Campos:
- titulo: nombre corto del cambio (para el nombre del archivo).
- cliente: el cliente o la operación afectada (p. ej. OLO, EPA, COFERSA, MAYOREO, Beval, Febeca, Sillaca); si son varios, sepáralos con coma.
- almacen: el país o almacén afectado (p. ej. Costa Rica, Venezuela).
- compania: la compañía (OLO si no se indicó otra).
- modulo: WMS, HH (handheld), Torre de Control, Interfaces, Reportes u otro módulo de eFlow, según el cambio.
- prioridad: "1" (alta), "2" (media) o "3" (baja), según el impacto en la operación.
- como, necesito, para: la historia de usuario principal («Como <rol>», «Necesito <qué>», «Para <beneficio>»), cada una en una frase sin repetir la palabra inicial.
- situacion_actual: cómo funciona hoy, con la evidencia encontrada (tablas, pantallas, parámetros; diferencias QA/PROD y por país si las hay). Párrafos cortos; puede usar viñetas con «- ».
- descripcion: el cambio solicitado, claro y verificable para ePRAC: qué debe hacer el sistema, reglas, pantallas y tablas afectadas, consideraciones por país y ambiente, y criterios de aceptación. Párrafos cortos y viñetas con «- ».
Escribe en español formal y claro, sin Markdown (solo viñetas con «- »).`;

export const ESQUEMA_SOLICITUD = {
  type: "object", additionalProperties: false,
  required: ["titulo", "cliente", "almacen", "compania", "modulo", "prioridad", "como", "necesito", "para", "situacion_actual", "descripcion"],
  properties: {
    titulo: { type: "string" }, cliente: { type: "string" }, almacen: { type: "string" }, compania: { type: "string" },
    modulo: { type: "string" }, prioridad: { type: "string", enum: ["1", "2", "3"] },
    como: { type: "string" }, necesito: { type: "string" }, para: { type: "string" },
    situacion_actual: { type: "string" }, descripcion: { type: "string" },
  },
};

// La conversación, en texto, para redactar la solicitud
// deno-lint-ignore no-explicit-any
export function conversacionParaSolicitud(historial: any[]) {
  return historial.slice(-8).map((h, i) => {
    const r = h?.respuesta ?? {};
    const lista = (xs: unknown, f: (x: any) => string) => Array.isArray(xs) && xs.length ? xs.map(f).join("\n") : "";
    return [`### Pregunta ${i + 1}\n${String(h?.pregunta ?? "")}`,
      r.reformulacion && `Reformulación: ${r.reformulacion}`, r.veredicto && `Veredicto: ${r.veredicto}`, r.resumen && `Resumen: ${r.resumen}`,
      r.analisis && `Análisis:\n${String(r.analisis).slice(0, 6000)}`,
      lista(r.implicaciones, x => `- Implicación (${x.severidad}) ${x.area}: ${x.detalle}`),
      lista(r.por_ambiente, x => `- ${x.pais} ${x.ambiente}: ${x.impacto} (evidencia: ${x.evidencia}${x.verificado ? "" : "; no verificado"})`),
      r.afecta && `Afecta · tablas: ${(r.afecta.tablas ?? []).join(", ")} · pantallas: ${(r.afecta.pantallas ?? []).join(", ")} · procesos: ${(r.afecta.procesos ?? []).join(", ")} · clientes: ${(r.afecta.clientes ?? []).join(", ")}`,
      lista(r.solicitudes_relacionadas, x => `- Precedente: ${x.titulo} (${x.relacion})`),
      r.recomendacion && `Recomendación: ${r.recomendacion}`,
      lista(r.preguntas_abiertas, x => `- Pregunta abierta: ${x}`),
    ].filter(Boolean).join("\n");
  }).join("\n\n");
}
