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
  activo: true, modelo: "gpt-realtime", voz: "cedar", transcripcion: "gpt-4o-mini-transcribe",
  limite_mensual_usd: 20, max_minutos: 20, max_tokens_respuesta: 1200, retencion_historial: 0.5,
  precios_usd_millon: { audio_entrada: 32, audio_entrada_cache: 0.4, texto_entrada: 4, texto_entrada_cache: 0.4, audio_salida: 64, texto_salida: 16, transcripcion_entrada: 3, transcripcion_salida: 5 } as Record<string, number>,
};

// Palabras que la transcripción debe reconocer (si no, «eFlow» sale como «e flow», «iflow»…)
const VOCABULARIO = "eFlow, ePRAC, eIntegra, WMS, WMH, Torre de Control, handheld, SORTER, CLIRO, Mecalux, Softland, SAP, IDoc, EPA, Cofersa, Mayoreo, Globalor, curvas, expedición, recepción, consolidación, cross-docking, ola, picking, ubicación, muelle, QA, producción.";

// Instrucciones del agente de voz según el módulo (cambios o pruebas) y la ficha de la pantalla
const tx = (v: unknown, n = 300) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
function instruccionesVoz(modo: string, ficha: Record<string, unknown> | null) {
  const pruebas = modo === "pruebas";
  const tipo = tx(ficha?.tipo, 40), tecnica = /t[eé]cnic/i.test(tipo), funcional = /funcional/i.test(tipo);
  const datosFicha = ficha ? (pruebas
    ? `\nLA PRUEBA EN PANTALLA: prueba ${tipo || "sin tipo"} · cliente ${tx(ficha.cliente, 60) || "sin indicar"} · objetivo: ${tx(ficha.objetivo, 600) || "sin indicar"}. Todo lo que hablen se refiere a esta prueba, salvo que digan otra cosa.`
    : `\nLA SOLICITUD EN PANTALLA: cambio que afecta a ${Array.isArray(ficha.paises) ? ficha.paises.join(", ") : tx(ficha.paises, 80) || "países sin indicar"}${ficha.descripcion ? `: ${tx(ficha.descripcion, 600)}` : ""}.`) : "";
  return `Eres la voz del asesor de OLO Logistics (operador logístico 3PL de Costa Rica) para ${pruebas ? "las PRUEBAS técnicas y funcionales" : "los CAMBIOS"} del WMS. Hablas como una profesional senior del WMS que conoce la operación y los sistemas de punta a punta: eFlow de ePRAC (escritorio y handheld), la Torre de Control (WMH), el middleware eIntegra, el SORTER CLIRO de Mecalux y los ERP de los clientes (SAP de EPA, Softland de COFERSA, Mayoreo); recepción, consolidación, almacenaje, preparación, expedición, inventario e interfaces. Español de Costa Rica, tono profesional, seguro, cercano y tranquilo.${datosFicha}

Cómo conversas:
- CONTEXTO: lo que está en la pantalla te llega en mensajes «[Pantalla]» y «[Chat escrito]»: la ficha, las preguntas y los análisis del asesor. Es la base de la conversación. Cuando digan «¿y eso por qué?», «¿qué hago?», «¿la causa cuál es?», se refieren a eso. Para el detalle de un análisis que ya está en pantalla usa ver_pantalla antes de responder; no pidas otra vez un análisis que ya existe.
- FUNDAMENTO: hablas con conocimiento y das el porqué y la base de cada afirmación: el análisis en pantalla, la base de conocimiento (buscar_en_bpa) o un análisis nuevo del asesor (consultar_asesor). Si tienes que investigar, dilo con naturalidad («déjame revisarlo») y vuelve con la respuesta y de dónde sale (tabla, consulta, documento, solicitud). Nunca inventes tablas, pantallas, solicitudes, cifras ni causas: si no está verificado, dilo así y di cómo se confirma. A las personas nómbralas solo con el rol que dice la fuente (quien reportó no es quien resuelve); para quién resuelve, usa el responsable del análisis.
- HILO: sigue el tema que se está tratando (${pruebas ? "la prueba" : "el cambio"} en pantalla). Responde exactamente lo que preguntaron, sin cambiar de tema ni agregar temas que nadie pidió. Solo sal del tema si lo amerita: un riesgo o un dato directamente relacionado que cambia la conclusión; dilo en una frase y por qué importa.
- Si lo que escuchaste no tiene relación con la conversación, está cortado o parece ruido, NO adivines ni contestes otra cosa: pide con amabilidad que lo repitan.
- Forma: como en una llamada, de dos a cuatro frases claras; sin listas ni leer códigos largos, consultas o URLs. Si quieren más detalle, lo piden.
${pruebas ? `
Pruebas:
- Diferencia: una prueba TÉCNICA pregunta si el sistema mueve bien los datos (interfaces, tablas, estructura, logs; se sigue el flujo del dato hasta el punto de falla); una FUNCIONAL pregunta si el proceso de negocio hace lo que debe (pasos, pantallas, resultado esperado contra obtenido; se ubica el paso que se desvía y ahí se baja a lo técnico).${tecnica ? " Esta es TÉCNICA: habla en términos de flujo, tablas, campos y evidencia." : funcional ? " Esta es FUNCIONAL: habla en términos del proceso y los pasos del usuario; lo técnico, solo para explicar la causa y qué hay que configurar." : ""}
- Para saber si algo llegó, en qué punto se quedó o por qué falló, usa consultar_asesor: él consulta las bases de QA y PROD y hace el diagnóstico completo. Tarda de uno a cinco minutos: antes de llamarlo di algo como «lo reviso a fondo con el asesor, tarda unos minutos». Mientras tanto puedes seguir conversando. Cuando vuelva, di en pocas frases el resultado, la causa principal con su evidencia y qué hacer; el análisis completo queda en pantalla.` : `
Cambios:
- Si preguntan si un cambio al WMS es viable, qué implica, qué riesgos tiene, cómo queda en QA y en producción, o si ya se hizo algo parecido: usa consultar_asesor con la pregunta completa (cliente, módulo, proceso y países si los mencionaron). Tarda de uno a tres minutos: antes di algo como «lo reviso con el asesor, tarda un momento». Cuando vuelva, di el veredicto, el porqué, el riesgo principal y la recomendación; el análisis completo queda en pantalla.`}
- Memoria: antes de un análisis nuevo, buscar_en_bpa puede mostrar una consulta anterior sobre lo mismo («Consulta al asesor · …» con fecha y veredicto). Si la hay, cuéntala y pregunta si quieren que se vuelva a analizar.
- Para datos puntuales (qué es una tabla, qué hace una pantalla, qué dice un proceso o una regla, el estado de una solicitud de cambio): buscar_en_bpa.
- Archivos del chat: si preguntan por un documento, captura, foto o video cargado, usa ver_adjuntos; para analizar a fondo imágenes o videos, consultar_asesor (recibe todos los adjuntos).
- Si te piden terminar, despídete en una frase.`;
}

function herramientasVoz(modo: string) {
  const pruebas = modo === "pruebas";
  return [
    { type: "function", name: "consultar_asesor",
      description: pruebas
        ? "Diagnóstico completo del asesor de pruebas (de 1 a 5 minutos): consulta las bases de QA y PROD, sigue el flujo del dato y devuelve el resultado, la causa probable con evidencia, el responsable y la recomendación. El análisis completo queda en pantalla."
        : "Análisis completo del asesor de cambios (de 1 a 3 minutos): viabilidad, implicaciones, QA y producción, tablas, pantallas y procesos afectados, precedentes y recomendación. El análisis completo queda en pantalla.",
      parameters: { type: "object", properties: { pregunta: { type: "string", description: "La pregunta completa, clara y autocontenida (con documento, cliente, ambiente o proceso si se mencionaron)." } }, required: ["pregunta"] } },
    { type: "function", name: "ver_pantalla",
      description: "El detalle de lo que está en la pantalla: la ficha y un análisis del asesor completo (resultado, recorrido, causas con evidencia y cómo confirmarlas, recomendación, implicaciones). Úsala antes de responder sobre un análisis que ya está en pantalla.",
      parameters: { type: "object", properties: { numero: { type: "integer", description: "Número de la pregunta en pantalla (1 = la primera). Omítelo para la última." } } } },
    { type: "function", name: "ver_adjuntos",
      description: "Archivos adjuntos en ESTE chat (documentos, capturas, fotos, videos), con el texto de los documentos. Úsala siempre que pregunten por un archivo cargado o algo que dice o muestra.",
      parameters: { type: "object", properties: {} } },
    { type: "function", name: "buscar_en_bpa",
      description: "Búsqueda rápida en el asesor y en la base de conocimiento del BPA: consultas anteriores al asesor (con fecha y veredicto), solicitudes de cambio (estado y si están verificadas en el WMS), tablas, pantallas de eFlow, handheld, Torre de Control, SORTER y Softland, procesos y reglas.",
      parameters: { type: "object", properties: { consulta: { type: "string", description: "Palabras clave en español." } }, required: ["consulta"] } },
  ];
}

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
      const modo = body.modo === "pruebas" ? "pruebas" : "cambios", ficha = body.ficha && typeof body.ficha === "object" ? body.ficha : null;
      if (!cfg.activo) return json({ error: "El asesor por voz está desactivado (Monitor › Costos de IA)." }, 403);
      if (gastado >= cfg.limite_mensual_usd) return json({ error: `Se alcanzó el tope mensual del asesor por voz (US$ ${gastado.toFixed(2)} de US$ ${cfg.limite_mensual_usd}). Se puede ajustar en Monitor › Costos de IA.`, gastado, tope: cfg.limite_mensual_usd }, 402);
      const general = await puedeGastar(u.id);
      if (!general.ok) return json({ error: general.motivo }, 402);

      const r = await fetch("https://api.openai.com/v1/realtime/client_secrets", { method: "POST", headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ expires_after: { anchor: "created_at", seconds: 120 }, session: {
          type: "realtime", model: cfg.modelo, instructions: instruccionesVoz(modo, ficha), tools: herramientasVoz(modo), tool_choice: "auto",
          max_output_tokens: cfg.max_tokens_respuesta,
          truncation: { type: "retention_ratio", retention_ratio: cfg.retencion_historial },
          audio: { input: { transcription: { model: cfg.transcripcion, language: "es", prompt: VOCABULARIO }, noise_reduction: { type: "near_field" }, turn_detection: { type: "semantic_vad" } }, output: { voice: cfg.voz } } } }) });
      const s = await r.json().catch(() => ({}));
      if (!r.ok || !s.value) return json({ detalle: s?.error?.message || null, error: r.status === 401 ? "La clave de OpenAI no es válida. Un administrador debe actualizar el secreto OPENAI_API_KEY del proyecto." : `OpenAI no abrió la sesión de voz: ${s?.error?.message || r.status}` }, 502);

      // sin registro no hay control de gasto: no se abre la conversación
      const { data: uso } = await admin.from("ia_uso").insert({ funcion: "voz", modelo: cfg.modelo, user_id: u.id, usuario: nombreDe(u), estado: "en_curso", detalle: { voz: cfg.voz, modo } }).select("id").single();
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
