// ═══════════════════════════════════════════════════════════════════════════
// VISTA · Asesor por voz — conversación en tiempo real (OpenAI Realtime, WebRTC).
// La función asesor-voz da una clave efímera (y aplica el tope mensual); el
// navegador habla directo con OpenAI. El agente de voz responde lo puntual con
// buscar_en_bpa (base de conocimiento) y delega los análisis en consultar_asesor,
// que usa el chat de siempre (onConsultar): el análisis completo queda en el hilo.
// El uso (tokens) se va registrando en la corrida del job «asesor_voz» (Monitor).
// ═══════════════════════════════════════════════════════════════════════════
import { useState, useRef, useEffect, useCallback } from "react";
import { supabase } from "../../lib/supabaseClient.js";
import { DESIGN } from "../../lib/constants.js";

const FASE = { conectando:["Conectando…", "#64748b"], escuchando:["Te escucho", "#15803d"], hablando:["Hablando", "#111827"],
  consultando:["Consultando al asesor… (de 1 a 5 min)", "#b45309"], buscando:["Buscando en el asesor y el BPA…", "#0369a1"], error:["Error", "#b91c1c"] };
const VACIO = { audio_entrada:0, audio_entrada_cache:0, texto_entrada:0, texto_entrada_cache:0, audio_salida:0, texto_salida:0, transcripcion_entrada:0, transcripcion_salida:0 };
const usd = n => `US$ ${n < 1 ? n.toFixed(3) : n.toFixed(2)}`;

// Lo esencial del análisis, para que el agente lo diga en voz (el completo queda en pantalla).
// Corto a propósito: cada token que vuelve al agente se cobra otra vez en cada turno siguiente.
const txt = v => typeof v === "string" ? v : v?.descripcion || v?.texto || v?.titulo || v?.causa || "";
const corto = (v, n) => String(v || "").replace(/\s+/g, " ").trim().slice(0, n);
const ORDEN_PROB = { alta:0, media:1, baja:2 };
const causasOrdenadas = x => [...(x.causas_probables || [])].sort((a, b) => (ORDEN_PROB[a.probabilidad] ?? 3) - (ORDEN_PROB[b.probabilidad] ?? 3));
function resumenParaVoz(x = {}) {
  const c = causasOrdenadas(x)[0];
  return { veredicto: x.veredicto, resumen: corto(x.resumen, 500), recomendacion: corto(txt(x.recomendacion), 300),
    ...(c ? { causa_principal: `${corto(c.causa, 220)} (probabilidad ${c.probabilidad})`, responsable: x.responsable } : {}),
    ...(x.implicaciones ? { riesgo_principal: corto(txt(x.implicaciones[0]), 200), precedentes: (x.solicitudes_relacionadas || []).slice(0, 2).map(s => s.titulo) } : {}) };
}
// Detalle de un análisis en pantalla (herramienta ver_pantalla): lo que se necesita para explicarlo, sin el Markdown largo ni las fuentes
function detalleParaVoz(x = {}) {
  return { reformulacion: corto(x.reformulacion, 300), veredicto: x.veredicto, resumen: corto(x.resumen, 700),
    recorrido: (x.recorrido || []).slice(0, 10).map(e => `${corto(e.etapa, 80)} · ${corto(e.sistema, 80)} · ${e.estado}: ${corto(e.detalle, 220)}`),
    causas: causasOrdenadas(x).slice(0, 5).map(c => ({ causa: corto(c.causa, 300), probabilidad: c.probabilidad, evidencia: corto(c.evidencia, 400), como_confirmar: corto(c.como_confirmar, 250) })),
    implicaciones: (x.implicaciones || []).slice(0, 5).map(i => corto(txt(i), 250)),
    por_ambiente: x.por_ambiente ? corto(JSON.stringify(x.por_ambiente), 600) : undefined,
    responsable: x.responsable, recomendacion: corto(txt(x.recomendacion), 500),
    falta: (x.informacion_necesaria || x.preguntas_abiertas || []).slice(0, 5).map(q => corto(txt(q), 200)),
    analisis: corto(x.analisis, 1500) };
}
// «[Pantalla]»: el módulo, la ficha y la conversación que se ve, para que el agente sepa de qué se habla
function contextoPantalla({ modo, ficha, turnos = [] }) {
  const f = !ficha ? "sin ficha todavía" : modo === "pruebas"
    ? `prueba ${ficha.tipo || "sin tipo"}, cliente ${ficha.cliente || "sin indicar"}, objetivo: ${corto(ficha.objetivo, 500)}`
    : `solicitud de cambio que afecta a ${(ficha.paises || []).join(", ") || "países sin indicar"}`;
  const lista = turnos.slice(-5).map((t, i, arr) => { const n = turnos.length - arr.length + i + 1, x = t.respuesta || {};
    const c = causasOrdenadas(x)[0];
    return `${n}) Pregunta${t.voz ? " (por voz)" : ""}: «${corto(t.pregunta, 300)}». ${t.cargando ? "El asesor la está analizando." : t.error ? `Falló: ${corto(t.error, 150)}.`
      : `Respuesta: ${x.veredicto || ""}. ${corto(x.resumen, 450)}${c ? ` Causa principal: ${corto(c.causa, 200)} (${c.probabilidad}).` : ""} Recomendación: ${corto(txt(x.recomendacion), 250)}`}`; });
  return `[Pantalla] Asesor de ${modo === "pruebas" ? "pruebas" : "cambios"} · ${f}. ${lista.length ? `Conversación en pantalla (${turnos.length} pregunta${turnos.length === 1 ? "" : "s"}; de la más vieja a la más nueva): ${lista.join(" ")} Para el detalle de cualquiera usa ver_pantalla con su número.` : "Todavía no hay preguntas en pantalla."}`;
}

async function mensajeError(error, data) {
  if (data?.error) return data.error;
  try { const j = await error?.context?.json(); if (j?.error) return j.error; } catch { /* sin cuerpo */ }
  return error?.message || "No se pudo abrir la conversación de voz.";
}

export function AsesorVoz({ onConsultar, obtenerAdjuntos = () => [], obtenerContexto = () => ({}), avisos = [], onCerrar }) {
  const [fase, setFase] = useState("conectando");
  const [lineas, setLineas] = useState([]);         // { rol: "tu" | "asesor", texto }
  const [mudo, setMudo] = useState(false);
  const [error, setError] = useState(null);
  const [cuenta, setCuenta] = useState({ costo:0, gastado:0, tope:20, seg:0 });
  const r = useRef({});                             // pc, dc, stream, audio, sesion, uso, consultas, turnos, t0, precios
  // las funciones del chat cambian en cada render: se usa siempre la última (la conexión se arma una sola vez)
  const props = useRef({ onConsultar, obtenerAdjuntos, obtenerContexto });
  useEffect(() => { props.current = { onConsultar, obtenerAdjuntos, obtenerContexto }; }, [onConsultar, obtenerAdjuntos, obtenerContexto]);

  const costoDe = (u, p) => Object.entries(p || {}).reduce((a, [k, precio]) => a + (u[k] || 0) * precio / 1e6, 0);
  const registrar = useCallback(async (final = false) => {
    const x = r.current; if (!x.sesion) return;
    await supabase.functions.invoke("asesor-voz", { body:{ accion:"registrar", sesion_id:x.sesion.sesion_id, uso:x.uso,
      duracion_s:(Date.now() - x.t0) / 1000, consultas:x.consultas, turnos:x.turnos, cortes:x.cortes, final } }).catch(() => {});
  }, []);

  // Libera micrófono y conexión y deja registrado el uso final (sin tocar la pantalla)
  const liberar = useCallback(async () => {
    const x = r.current; if (x.cerrado) return false; x.cerrado = true;
    clearInterval(x.intervalo);
    try { x.dc?.close(); x.pc?.close(); } catch { /* ya cerrado */ }
    x.stream?.getTracks().forEach(t => t.stop());
    if (x.audio) x.audio.srcObject = null;
    await registrar(true);
    return true;
  }, [registrar]);
  // Termina la conversación: con motivo deja el aviso en pantalla; sin motivo cierra el panel
  const terminar = useCallback(async (motivo) => {
    await liberar();
    if (motivo) { setFase("error"); setError(motivo); } else onCerrar();
  }, [liberar, onCerrar]);

  const enviar = (ev) => { const dc = r.current.dc; if (dc?.readyState === "open") dc.send(JSON.stringify(ev)); };
  // Avisos del chat escrito: entran como contexto; los que traen respuesta del asesor, además, se dicen en voz
  const hablarAviso = useCallback(() => {
    if (r.current.respondiendo) { r.current.hablarPendiente = true; return; }
    const dc = r.current.dc; if (dc?.readyState !== "open") return;
    dc.send(JSON.stringify({ type:"response.create", response:{ instructions:"Avisa en una o dos frases que ya llegó el análisis del asesor a la pregunta escrita y di su conclusión; el detalle está en pantalla. No repitas todo." } }));
  }, []);
  const enviados = useRef(new Set());
  const enviarAvisos = () => {
    if (r.current.dc?.readyState !== "open") return;
    for (const a of avisosRef.current) {
      if (enviados.current.has(a.id)) continue;
      enviados.current.add(a.id);
      enviar({ type:"conversation.item.create", item:{ type:"message", role:"system", content:[{ type:"input_text", text:`[Chat escrito] ${a.texto}` }] } });
      if (a.hablar) hablarAviso();
    }
  };
  const avisosRef = useRef(avisos);
  useEffect(() => { avisosRef.current = avisos; enviarAvisos(); }, [avisos]); // eslint-disable-line react-hooks/exhaustive-deps
  const linea = (rol, texto) => texto?.trim() && setLineas(ls => [...ls, { rol, texto: texto.trim() }].slice(-40));

  const herramienta = useCallback(async (nombre, args, callId) => {
    let salida;
    try {
      if (nombre === "consultar_asesor") {
        setFase("consultando"); r.current.consultas++;
        const respuesta = await props.current.onConsultar(String(args.pregunta || ""));
        salida = respuesta ? resumenParaVoz(respuesta) : { error: "El asesor no pudo responder; ofrece intentarlo de nuevo." };
      } else if (nombre === "ver_pantalla") {
        const { ficha, turnos = [] } = props.current.obtenerContexto();
        const listos = turnos.filter(t => t.respuesta && !t.error);
        const n = Number(args.numero) > 0 ? Number(args.numero) : turnos.length;
        const t = turnos[n - 1];
        salida = !turnos.length ? { ficha, nota: "Todavía no hay preguntas ni análisis en pantalla." }
          : !t ? { error: `No hay una pregunta número ${n}; en pantalla hay ${turnos.length}.` }
          : t.cargando ? { numero: n, pregunta: t.pregunta, nota: "El asesor todavía la está analizando.", ultimo_listo: listos.length ? detalleParaVoz(listos[listos.length - 1].respuesta) : null }
          : t.error ? { numero: n, pregunta: t.pregunta, error: t.error }
          : { numero: n, de: turnos.length, ficha, pregunta: t.pregunta, analisis: detalleParaVoz(t.respuesta) };
      } else if (nombre === "ver_adjuntos") {
        // los archivos de esta conversación (enviados o esperando en la caja de texto), al momento
        const lista = props.current.obtenerAdjuntos();
        salida = lista.length ? { adjuntos: lista.map(a => ({ nombre: a.nombre, tipo: a.tipo, nota: a.nota || null, enviado: a.enviado,
          texto: a.texto ? String(a.texto).slice(0, 3500) : null, imagenes: (a.imagenes || []).length,
          como_analizar_imagenes: (a.imagenes || []).length ? "Para ver lo que muestran las imágenes o el video, usa consultar_asesor: el asesor las recibe." : null })) }
          : { adjuntos: [], nota: "No hay archivos adjuntos en esta conversación." };
      } else if (nombre === "buscar_en_bpa") {
        setFase("buscando");
        const { data } = await supabase.functions.invoke("asesor-voz", { body:{ accion:"buscar", consulta: String(args.consulta || "") } });
        salida = { resultados: (Array.isArray(data) ? data : []).map(d => ({ titulo: d.titulo, fragmento: String(d.fragmento || "").replace(/<[^>]+>/g, "").slice(0, 400) })) };
      } else salida = { error: `Herramienta desconocida: ${nombre}` };
    } catch (e) { salida = { error: e.message }; }
    enviar({ type:"conversation.item.create", item:{ type:"function_call_output", call_id: callId, output: JSON.stringify(salida) } });
    enviar({ type:"response.create" });
  }, []);

  const evento = useCallback((ev) => {
    const x = r.current;
    switch (ev.type) {
      case "input_audio_buffer.speech_started": setFase("escuchando"); break;
      case "response.created": x.respondiendo = true; break;
      case "output_audio_buffer.started": setFase("hablando"); break;
      case "output_audio_buffer.stopped": setFase(f => f === "hablando" ? "escuchando" : f); break;
      case "conversation.item.input_audio_transcription.completed": {
        linea("tu", ev.transcript); x.turnos++;
        const u = ev.usage || {};
        x.uso.transcripcion_entrada += u.input_tokens || 0; x.uso.transcripcion_salida += u.output_tokens || 0;
        break; }
      case "response.output_audio_transcript.done": case "response.audio_transcript.done": linea("asesor", ev.transcript); break;
      case "response.done": {
        x.respondiendo = false;
        // respuestas que no terminaron: por el límite de largo o porque se detectó que hablaste (o ruido/eco)
        const st = ev.response?.status, motivo = ev.response?.status_details?.reason;
        if (st === "incomplete" || st === "cancelled") { const k = `${st}:${motivo || "?"}`; x.cortes[k] = (x.cortes[k] || 0) + 1; }
        if (x.hablarPendiente) { x.hablarPendiente = false; setTimeout(() => hablarAviso(), 300); }
        const u = ev.response?.usage, it = u?.input_token_details || {}, ot = u?.output_token_details || {}, cd = it.cached_tokens_details || {};
        if (u) {
          x.uso.audio_entrada += (it.audio_tokens || 0) - (cd.audio_tokens || 0); x.uso.audio_entrada_cache += cd.audio_tokens || 0;
          x.uso.texto_entrada += (it.text_tokens || 0) - (cd.text_tokens || 0); x.uso.texto_entrada_cache += cd.text_tokens || 0;
          x.uso.audio_salida += ot.audio_tokens || 0; x.uso.texto_salida += ot.text_tokens || 0;
          const costo = costoDe(x.uso, x.sesion?.precios);
          setCuenta(c => ({ ...c, costo }));
          // tope mensual: corta si esta conversación lo alcanza
          if (x.sesion && x.sesion.gastado + costo >= x.sesion.tope) terminar(`Se alcanzó el tope mensual del asesor por voz (US$ ${x.sesion.tope}). La conversación se cerró.`);
        }
        for (const o of ev.response?.output || []) if (o.type === "function_call") {
          let args = {}; try { args = JSON.parse(o.arguments || "{}"); } catch { /* argumentos vacíos */ }
          herramienta(o.name, args, o.call_id);
        }
        break; }
      case "error": setError(ev.error?.message || "Error en la conversación de voz."); break;
      default: break;
    }
  }, [herramienta, terminar, hablarAviso]);

  useEffect(() => {
    const x = r.current; Object.assign(x, { uso: { ...VACIO }, consultas: 0, turnos: 0, cortes: {}, cerrado: false });
    let vivo = true;
    // arranque diferido: en el doble montaje de desarrollo el primero se cancela antes de abrir sesión
    const arranque = setTimeout(async () => {
      try {
        const ctx = props.current.obtenerContexto();
        const { data, error } = await supabase.functions.invoke("asesor-voz", { body:{ accion:"sesion", modo: ctx.modo, ficha: ctx.ficha || undefined } });
        if (error || !data?.client_secret) throw new Error(await mensajeError(error, data));
        // desmontado mientras se abría (doble montaje de desarrollo): se cierra esa sesión en $0
        if (!vivo) { supabase.functions.invoke("asesor-voz", { body:{ accion:"registrar", sesion_id:data.sesion_id, uso:VACIO, duracion_s:0, consultas:0, turnos:0, final:true } }); return; }
        x.sesion = data; x.t0 = Date.now();
        setCuenta(c => ({ ...c, gastado: data.gastado || 0, tope: data.tope }));
        x.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        x.pc = new RTCPeerConnection();
        x.audio = new Audio(); x.audio.autoplay = true;
        x.pc.ontrack = e => { x.audio.srcObject = e.streams[0]; };
        x.pc.addTrack(x.stream.getAudioTracks()[0], x.stream);
        x.dc = x.pc.createDataChannel("oai-events");
        x.dc.onmessage = e => { try { evento(JSON.parse(e.data)); } catch { /* evento no JSON */ } };
        x.dc.onopen = () => {
          setFase("escuchando");
          // el agente sabe desde el inicio qué hay en pantalla (ficha y conversación) y qué archivos hay en el chat
          const ctx = props.current.obtenerContexto(), hay = (ctx.turnos || []).length > 0;
          enviar({ type:"conversation.item.create", item:{ type:"message", role:"system", content:[{ type:"input_text", text: contextoPantalla(ctx) }] } });
          const adjs = props.current.obtenerAdjuntos();
          if (adjs.length) enviar({ type:"conversation.item.create", item:{ type:"message", role:"system", content:[{ type:"input_text",
            text:`En este chat hay ${adjs.length} archivo${adjs.length === 1 ? "" : "s"} adjunto${adjs.length === 1 ? "" : "s"}: ${adjs.map(a => `${a.nombre} (${a.tipo})`).join(", ")}. Si preguntan por ellos, léelos con ver_adjuntos; para analizar imágenes o videos usa consultar_asesor.` }] } });
          // los avisos anteriores a abrir la voz ya están en el contexto de la pantalla
          for (const a of avisosRef.current) enviados.current.add(a.id);
          enviar({ type:"response.create", response:{ instructions: hay || ctx.ficha
            ? `Saluda en una sola frase corta y retoma el tema que está en pantalla (dilo en pocas palabras, sin repetir el análisis); pregunta qué quieren revisar.${adjs.length ? " Menciona que ves los archivos adjuntos." : ""}`
            : `Saluda en una sola frase corta: eres el asesor de OLO para ${ctx.modo === "pruebas" ? "las pruebas" : "los cambios"} del WMS y preguntas en qué puedes ayudar.${adjs.length ? " Menciona que ves los archivos adjuntos del chat." : ""}` } });
        };
        const oferta = await x.pc.createOffer(); await x.pc.setLocalDescription(oferta);
        const resp = await fetch("https://api.openai.com/v1/realtime/calls", { method:"POST", body: oferta.sdp, headers:{ Authorization:`Bearer ${data.client_secret}`, "Content-Type":"application/sdp" } });
        if (!resp.ok) throw new Error(`OpenAI rechazó la conexión de voz (${resp.status}): ${(await resp.text()).slice(0, 160)}`);
        await x.pc.setRemoteDescription({ type:"answer", sdp: await resp.text() });
        // cada 30 s se guarda el uso (por si se cierra el navegador) y se vigila la duración máxima
        x.intervalo = setInterval(() => {
          const seg = Math.round((Date.now() - x.t0) / 1000);
          setCuenta(c => ({ ...c, seg }));
          if (seg % 30 < 2) registrar(false);
          if (seg >= (x.sesion.max_minutos || 20) * 60) terminar(`La conversación llegó al máximo de ${x.sesion.max_minutos} minutos y se cerró.`);
        }, 1000);
      } catch (e) {
        if (!vivo) return;
        terminar(e.name === "NotAllowedError" ? "El navegador no dio permiso para usar el micrófono." : e.message);
      }
    }, 60);
    // al desmontar (o en el doble montaje de desarrollo) solo se libera: no se cierra el panel
    return () => { vivo = false; clearTimeout(arranque); liberar(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { r.current.stream?.getAudioTracks().forEach(t => { t.enabled = !mudo; }); }, [mudo]);

  const [fl, fc] = FASE[error ? "error" : fase] || FASE.conectando;
  const btn = { fontSize:12.5, fontWeight:700, border:"none", borderRadius:7, padding:"6px 12px", cursor:"pointer", fontFamily:DESIGN.font };
  return <div style={{ borderBottom:`1px solid ${DESIGN.border}`, background:"#f8fafc", padding:"10px 14px" }}>
    <style>{`@keyframes vozPulso { 0% { box-shadow:0 0 0 0 ${fc}66 } 70% { box-shadow:0 0 0 10px ${fc}00 } 100% { box-shadow:0 0 0 0 ${fc}00 } }`}</style>
    <div style={{ display:"flex", gap:10, alignItems:"center", flexWrap:"wrap" }}>
      <span style={{ width:12, height:12, borderRadius:"50%", background:fc, animation: error ? "none" : "vozPulso 1.6s infinite", flexShrink:0 }}/>
      <b style={{ fontSize:14, color:fc }}>{mudo && !error ? "Micrófono silenciado" : fl}</b>
      <span style={{ fontSize:12.5, color:DESIGN.muted }}>{Math.floor(cuenta.seg / 60)}:{String(cuenta.seg % 60).padStart(2, "0")} · esta conversación {usd(cuenta.costo)} · mes {usd(cuenta.gastado + cuenta.costo)} de US$ {cuenta.tope}</span>
      <span style={{ marginLeft:"auto", display:"flex", gap:6 }}>
        {!error && <button onClick={() => setMudo(m => !m)} style={{ ...btn, background:mudo ? "#fee2e2" : "#fff", color:mudo ? "#b91c1c" : DESIGN.inkSoft, border:`1px solid ${DESIGN.border}` }}>{mudo ? "Activar micrófono" : "Silenciar"}</button>}
        <button onClick={() => error ? onCerrar() : terminar()} style={{ ...btn, background:"#b91c1c", color:"#fff" }}>{error ? "Cerrar" : "Terminar"}</button>
      </span>
    </div>
    {error && <div style={{ fontSize:13, color:"#991b1b", marginTop:6 }}>{error}</div>}
    {lineas.length > 0 && <div style={{ display:"grid", gap:3, marginTop:8, maxHeight:140, overflowY:"auto" }}>
      {lineas.slice(-6).map((l, i) => <div key={i} style={{ fontSize:13, lineHeight:1.45, color:l.rol === "tu" ? DESIGN.ink : "#1f2937" }}>
        <b>{l.rol === "tu" ? "Tú" : "Asesor"}:</b> {l.texto}</div>)}
    </div>}
    {!error && !lineas.length && <div style={{ fontSize:12.5, color:DESIGN.muted, marginTop:6 }}>Habla con normalidad; puedes interrumpirlo. Las consultas de análisis aparecen abajo con su análisis completo.</div>}
  </div>;
}
