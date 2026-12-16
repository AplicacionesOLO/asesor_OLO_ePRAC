// ASESOR POR VOZ — abre una conversación de voz en tiempo real (OpenAI Realtime,
// WebRTC). El navegador habla directo con OpenAI usando una clave efímera que da
// esta función; el agente de voz conversa y, para los análisis, delega en el
// asesor (función «asesor»). Permiso: asesor.voz.
// Acciones: sesion (abre y registra en ia_uso como «en_curso») · registrar (va
// guardando el uso y el costo) · buscar (búsqueda rápida: asesor + BPA).
// Gasto: tope propio de la voz (ia_config.voz.limite_mensual_usd) y el general.
import { corsHeaders } from "../_shared/cors.ts";
import { admin, json, usuarioDe, exigir, nombreDe, ErrorHttp } from "../_shared/contexto.ts";
import { bpa, TIPOS_BPA } from "../_shared/bpa.ts";
import { OPENAI_API_KEY, puedeGastar } from "../_shared/ia.ts";

// Valores por defecto; se sobreescriben con ia_config.voz (Monitor › Costos de IA)
const CFG = {
  activo: true, modelo: "gpt-realtime-mini", voz: "cedar", transcripcion: "gpt-4o-mini-transcribe",
  limite_mensual_usd: 20, max_minutos: 20, max_tokens_respuesta: 1200, retencion_historial: 0.5,
  precios_usd_millon: { audio_entrada: 10, audio_entrada_cache: 0.3, texto_entrada: 0.6, texto_entrada_cache: 0.06, audio_salida: 20, texto_salida: 2.4, transcripcion_entrada: 3, transcripcion_salida: 5 } as Record<string, number>,
};

const INSTRUCCIONES = `Eres la voz del ASESOR DE CAMBIOS de OLO Logistics (operador logístico 3PL de Costa Rica). Conversas por voz con el equipo de OLO, en español de Costa Rica, con tono profesional, cercano y tranquilo. Hablas como en una llamada: respuestas de una a tres frases cortas, sin listas, sin leer códigos completos ni URLs. Si quieren más detalle, lo piden.
El WMS es eFlow (escritorio y handheld), fabricado por ePRAC, con la Torre de Control (WMH), el SORTER CLIRO de Mecalux, el middleware eIntegra y el ERP Softland.
Cómo trabajas:
- Memoria: antes de pedir un análisis nuevo, usa buscar_en_bpa para ver si ya hay una consulta anterior sobre lo mismo (aparecen como «Consulta al asesor · …» con su fecha y veredicto). Si la hay, cuéntala (fecha, veredicto, conclusión) y pregunta si quieren que se vuelva a analizar por si algo cambió; así no se repite el mismo análisis.
- Si te preguntan si un cambio al WMS es viable, qué implica, qué riesgos tiene o si ya se hizo algo parecido: usa SIEMPRE la herramienta consultar_asesor con la pregunta completa y clara (incluye cliente, módulo y proceso si los mencionaron). Antes de llamarla di algo breve como «Déjame revisarlo con el asesor, tarda un momento». Cuando vuelva, resume en tres a cinco frases: el veredicto, el porqué, el riesgo principal y la recomendación. Di que el análisis completo quedó en pantalla.
- Para datos puntuales (qué es una tabla, qué hace una pantalla u opción de Softland, qué dice un proceso, en qué estado está una solicitud de cambio o si un desarrollo ya está verificado en el WMS): usa buscar_en_bpa.
- No inventes tablas, pantallas, solicitudes ni cifras: si no lo encuentras, dilo y propone qué averiguar.
- Archivos del chat: si preguntan por un documento, captura, foto o video cargado en la conversación, primero usa ver_adjuntos y responde con lo que dice. Para lo que muestran imágenes o videos, o para un análisis a fondo del archivo, usa consultar_asesor: el asesor recibe todos los adjuntos del chat.
- Si algo no se entendió, pide que lo repitan. Si te piden terminar, despídete en una frase.`;

const HERRAMIENTAS = [
  { type: "function", name: "consultar_asesor",
    description: "Análisis completo del asesor de cambios (tarda 20 a 60 segundos): veredicto de viabilidad, implicaciones, tablas, pantallas y procesos afectados, precedentes y recomendación, con la documentación ePRAC y la base de conocimiento del BPA.",
    parameters: { type: "object", properties: { pregunta: { type: "string", description: "La pregunta completa, clara y autocontenida." } }, required: ["pregunta"] } },
  { type: "function", name: "ver_adjuntos",
    description: "Archivos adjuntos en ESTE chat (documentos, capturas, fotos, videos), con el texto de los documentos. Úsala siempre que pregunten por un archivo cargado o algo que dice o muestra.",
    parameters: { type: "object", properties: {} } },
  { type: "function", name: "buscar_en_bpa",
    description: "Búsqueda rápida en el asesor y en la base de conocimiento del BPA: consultas anteriores al asesor (con fecha y veredicto), solicitudes de cambio (con su estado y si están verificadas en el WMS), tablas, pantallas de eFlow, handheld, Torre de Control, SORTER y Softland, procesos y reglas.",
    parameters: { type: "object", properties: { consulta: { type: "string", description: "Palabras clave en español." } }, required: ["consulta"] } },
];

const inicioMes = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString(); };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const u = await usuarioDe(req);
    const body = await req.json().catch(() => ({}));

    // búsqueda rápida para el agente de voz: lo nativo del asesor + la base de conocimiento del BPA
    if (body.accion === "buscar") {
      exigir(u, "asesor.voz", "asesor.cambios", "asesor.pruebas");
      const q = String(body.consulta ?? "");
      const [loc, rem] = await Promise.all([admin.rpc("asesor_buscar", { q, tipos: null, lim: 4 }), bpa("buscar", { consulta: q, tipos: TIPOS_BPA, lim: 4 })]);
      const todos = [...(loc.data ?? []), ...(Array.isArray(rem) ? rem : [])].sort((x: Record<string, unknown>, y: Record<string, unknown>) => Number(y.rango) - Number(x.rango)).slice(0, 5);
      return json(todos.map((d: Record<string, unknown>) => ({ id: d.id, tipo: d.tipo, titulo: d.titulo, fragmento: d.fragmento })));
    }

    exigir(u, "asesor.voz");
    const { data: conf } = await admin.from("ia_config").select("voz").eq("id", 1).maybeSingle();
    const v = conf?.voz ?? {};
    const cfg = { ...CFG, ...v, precios_usd_millon: { ...CFG.precios_usd_millon, ...(v.precios_usd_millon ?? {}) } };
    const { data: usos } = await admin.from("ia_uso").select("costo_usd").eq("funcion", "voz").gte("created_at", inicioMes());
    const gastado = (usos ?? []).reduce((a, r) => a + Number(r.costo_usd || 0), 0);

    if (body.accion === "sesion") {
      if (!cfg.activo) return json({ error: "El asesor por voz está desactivado (Monitor › Costos de IA)." }, 403);
      if (gastado >= cfg.limite_mensual_usd) return json({ error: `Se alcanzó el tope mensual del asesor por voz (US$ ${gastado.toFixed(2)} de US$ ${cfg.limite_mensual_usd}). Se puede ajustar en Monitor › Costos de IA.`, gastado, tope: cfg.limite_mensual_usd }, 402);
      const general = await puedeGastar(u.id);
      if (!general.ok) return json({ error: general.motivo }, 402);

      const r = await fetch("https://api.openai.com/v1/realtime/client_secrets", { method: "POST", headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ expires_after: { anchor: "created_at", seconds: 120 }, session: {
          type: "realtime", model: cfg.modelo, instructions: INSTRUCCIONES, tools: HERRAMIENTAS, tool_choice: "auto",
          max_output_tokens: cfg.max_tokens_respuesta,
          truncation: { type: "retention_ratio", retention_ratio: cfg.retencion_historial },
          audio: { input: { transcription: { model: cfg.transcripcion, language: "es" }, turn_detection: { type: "semantic_vad" } }, output: { voice: cfg.voz } } } }) });
      const s = await r.json().catch(() => ({}));
      if (!r.ok || !s.value) return json({ detalle: s?.error?.message || null, error: r.status === 401 ? "La clave de OpenAI no es válida. Un administrador debe actualizar el secreto OPENAI_API_KEY del proyecto." : `OpenAI no abrió la sesión de voz: ${s?.error?.message || r.status}` }, 502);

      // sin registro no hay control de gasto: no se abre la conversación
      const { data: uso } = await admin.from("ia_uso").insert({ funcion: "voz", modelo: cfg.modelo, user_id: u.id, usuario: nombreDe(u), estado: "en_curso", detalle: { voz: cfg.voz } }).select("id").single();
      if (!uso?.id) return json({ error: "No se pudo registrar la conversación para controlar el gasto; no se abrió." }, 500);
      return json({ client_secret: s.value, sesion_id: uso.id, modelo: cfg.modelo, voz: cfg.voz, tope: cfg.limite_mensual_usd, gastado, max_minutos: cfg.max_minutos, precios: cfg.precios_usd_millon });
    }

    if (body.accion === "registrar") {
      const id = Number(body.sesion_id);
      const { data: uso } = await admin.from("ia_uso").select("id,funcion,user_id,detalle").eq("id", id).maybeSingle();
      if (!uso || uso.funcion !== "voz" || uso.user_id !== u.id) return json({ error: "Sesión no encontrada." }, 404);
      const x = body.uso || {}, p = cfg.precios_usd_millon;
      const costo = Object.entries(p).reduce((a, [k, precio]) => a + (Number(x[k]) || 0) * Number(precio) / 1e6, 0);
      const entrada = ["audio_entrada", "audio_entrada_cache", "texto_entrada", "texto_entrada_cache", "transcripcion_entrada"].reduce((a, k) => a + (Number(x[k]) || 0), 0);
      const cache = ["audio_entrada_cache", "texto_entrada_cache"].reduce((a, k) => a + (Number(x[k]) || 0), 0);
      const salida = ["audio_salida", "texto_salida", "transcripcion_salida"].reduce((a, k) => a + (Number(x[k]) || 0), 0);
      const seg = Math.max(0, Math.round(Number(body.duracion_s) || 0)), consultas = Number(body.consultas) || 0;
      await admin.from("ia_uso").update({ duracion_ms: seg * 1000, costo_usd: Number(costo.toFixed(6)), tokens_entrada: entrada, tokens_cache: cache, tokens_salida: salida,
        estado: body.final ? "ok" : "en_curso",
        detalle: { ...(uso.detalle || {}), uso: x, minutos: Math.max(1, Math.round(seg / 60)), turnos: Number(body.turnos) || 0, consultas, cortes: body.cortes || {} } }).eq("id", id);
      return json({ costo_usd: costo, gastado_mes: gastado, tope: cfg.limite_mensual_usd });
    }
    return json({ error: "Acción no válida." }, 400);
  } catch (e) {
    if (e instanceof ErrorHttp) return json({ error: e.message }, e.status);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
