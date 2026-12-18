// ═══════════════════════════════════════════════════════════════════════════
// VISTAS DEL ASESOR (cada una según los permisos del usuario)
// · Asesor de cambios y Asesor de pruebas: dos módulos (menú, permiso y conversaciones
//   propios) sobre la misma Edge Function «asesor». El de pruebas consulta EN VIVO las
//   bases por el puente de datos.
// · Documentación oficial ePRAC: cargador (EpracCargador), solicitudes de cambio
//   con estado editable, desarrollos, interfaces y Excel. Nativo de este proyecto.
// · Base de conocimiento: lo que sabe el BPA, por su API (Conocimiento.jsx).
// · Conocimiento abstracto: correos, chats, capturas y notas que la IA clasifica.
// ═══════════════════════════════════════════════════════════════════════════
import { useState, useEffect, useCallback, useRef, Fragment } from "react";
import { supabase } from "../../lib/supabaseClient.js";
import { EpracCargador } from "./EpracCargador.jsx";
import { useAuth } from "../../auth/AuthContext.jsx";
import { prepararAdjunto, paraElModelo, guardarAdjunto, DESTINOS, MAX_MB } from "../../lib/adjuntos.js";
import { AsesorVoz } from "./AsesorVoz.jsx";
import { DESIGN } from "../../lib/constants.js";
import { Markdown } from "../../components/Markdown.jsx";
import { Conocimiento } from "./Conocimiento.jsx";
import { Icono } from "../../components/iconos.jsx";
import { Origen } from "../../components/ui.jsx";

const VEREDICTO = {
  viable:             { label:"Viable",                color:"#15803d", bg:"#f9fafb" },
  viable_con_riesgos: { label:"Viable, con riesgos",   color:"#b45309", bg:"#f9fafb" },
  no_recomendable:    { label:"No recomendable",       color:"#b91c1c", bg:"#f9fafb" },
  falta_informacion:  { label:"Falta información",     color:"#475569", bg:"#f9fafb" },
};
const ESTADOS = { aplicada:"Aplicada", en_desarrollo:"En desarrollo", pendiente:"Pendiente", rechazada:"Rechazada", por_definir:"Por definir" };
const COLOR_ESTADO = { aplicada:"#15803d", en_desarrollo:"#334155", pendiente:"#b45309", rechazada:"#b91c1c", por_definir:"#64748b" };
const SEV = { alta:"#b91c1c", media:"#b45309", baja:"#15803d" };
const th = { textAlign:"left", fontSize:10.5, fontWeight:700, color:DESIGN.muted, letterSpacing:"0.06em", textTransform:"uppercase", padding:"8px 10px", borderBottom:`1px solid ${DESIGN.border}`, background:DESIGN.sunken };
const td = { fontSize:12.5, color:DESIGN.ink, padding:"8px 10px", borderBottom:`1px solid ${DESIGN.border}`, verticalAlign:"top" };
const btn = { fontSize:12.5, fontWeight:700, border:"none", borderRadius:7, padding:"7px 13px", cursor:"pointer", fontFamily:DESIGN.font };
const fecha = f => f ? new Date(f).toLocaleString("es-CR", { dateStyle:"medium", timeStyle:"short" }) : "—";

export function AsesorView({ seccion, verSol, setVerSol, irA }) {
  if (seccion === "eprac") return <DocumentacionEprac verSol={verSol} setVerSol={setVerSol}/>;
  if (seccion === "conocimiento") return <Conocimiento/>;
  if (seccion === "abstracto") return <Abstracto/>;
  return <Consultar modo={seccion === "pruebas" ? "pruebas" : "cambios"} onVerSolicitud={id => { setVerSol(id); irA("eprac"); }} irA={irA}/>;
}

// ── Consultar: conversación con el asesor ───────────────────────────────────
const nuevoId = () => (crypto.randomUUID ? crypto.randomUUID() : `c-${Date.now()}-${Math.random().toString(36).slice(2)}`);
const EJEMPLOS = ["¿Ya se pidió a ePRAC que las reglas USA_LECTOR_HH se puedan activar por zona? ¿Qué implica?",
  "¿Se puede asignar una misma expedición a dos camiones en el carga camión?",
  "Queremos agregar la fecha prometida del pedido en Órdenes de Expedición: ¿es posible y qué afecta?"];

// Dos módulos del asesor (misma Edge Function, distinto foco): cada uno con su menú,
// su permiso (asesor.cambios / asesor.pruebas) y sus propias conversaciones.
const SKINS = {
  cambios: { titulo:"Asesor de cambios", corto:"Cambios", icono:"", color:"#111827", suave:"#f9fafb", borde:"#e5e7eb", claro:"#9ca3af",
    pregunta:"¿Qué cambio quieres hacer en el WMS?",
    sub:"Indica a qué países afecta la solicitud: el asesor consulta EN VIVO las bases de esos países, compara QA y producción, revisa las solicitudes a ePRAC, las pantallas y los procesos, y te dice si es viable, qué implica y qué recomienda. Al final puedes generar la solicitud de cambio en Word.",
    ejemplos: EJEMPLOS, placeholder:"Describe el cambio o el problema…", pensando:"está revisando solicitudes, tablas, pantallas y procesos" },
  pruebas: { titulo:"Asesor de pruebas funcionales y técnicas", corto:"Pruebas", icono:"", color:"#111827", suave:"#f9fafb", borde:"#e5e7eb", claro:"#9ca3af",
    pregunta:"¿Qué vas a probar?",
    sub:"Indica el tipo de prueba, el cliente y el objetivo. El asesor consulta EN VIVO y en solo lectura las bases de eFlow, eIntegra y Torre de Control, en QA y producción: da prioridad al cliente de la prueba, pero busca en todas las bases y fuentes lo que sirva, y te dice qué revisar, qué puede fallar y, con evidencia, si lo que enviaste llegó.",
    ejemplos:["Envié las curvas de la expedición 4500123456 de EPA a QA hace una hora: ¿llegaron?", "La expedición 80012345 de COFERSA no aparece en eFlow de producción: ¿qué pasó?", "¿Qué errores de interfaz hubo hoy en producción para EPA?"],
    placeholder:"Documento, cliente, ambiente y qué enviaste…", pensando:"está consultando las bases de QA y producción" },
};
const VEREDICTO_PRUEBA = {
  llego_ok:          { label:"Llegó bien",          color:"#15803d", bg:"#f9fafb" },
  llego_con_errores: { label:"Llegó con errores",   color:"#b91c1c", bg:"#f9fafb" },
  en_proceso:        { label:"En proceso",          color:"#334155", bg:"#f8fafc" },
  no_llego:          { label:"No llegó",            color:"#b91c1c", bg:"#f9fafb" },
  falta_informacion: { label:"Falta información",   color:"#475569", bg:"#f9fafb" },
};
const esPrueba = (t) => t?.modo === "pruebas" || t?.respuesta?.modo === "pruebas";
const veredictoDe = (t) => (esPrueba(t) ? VEREDICTO_PRUEBA : VEREDICTO)[t?.respuesta?.veredicto] || VEREDICTO.falta_informacion;
const RESPONSABLE = { nadie:"Nadie: está bien", erp_cliente:"ERP / middleware del cliente", eprac:"ePRAC", aplicaciones_olo:"Aplicaciones OLO", operacion:"Operación (datos maestros o piso)", por_definir:"Por definir" };

// Estado del puente de datos (acceso en vivo a las bases): su latido en jobs.puente_bd
function usePuente(activo) {
  const [p, setP] = useState(null);
  useEffect(() => {
    if (!activo) return;
    let vivo = true;
    const leer = () => supabase.from("jobs").select("ultima_revision,equipo").eq("id", "puente_bd").maybeSingle()
      .then(({ data }) => { if (vivo) setP(data ? { hace: data.ultima_revision ? (Date.now() - new Date(data.ultima_revision).getTime()) / 1000 : null, equipo: data.equipo } : { hace:null }); });
    leer(); const i = setInterval(leer, 30000);
    return () => { vivo = false; clearInterval(i); };
  }, [activo]);
  return p;
}

const modoDe = (r) => (r?.modo === "pruebas" ? "pruebas" : "cambios");

function Consultar({ modo, onVerSolicitud, irA }) {
  const { puede, perfil: profile } = useAuth();
  const sk = SKINS[modo];
  const isAdmin = puede("asesor.conversaciones.eliminar");
  const puedeVoz = puede("asesor.voz");
  // vista de pruebas: ficha de «Iniciar prueba» (tipo, cliente, objetivo). Orienta al agente y viaja con cada pregunta.
  const [ficha, setFicha] = useState(null);
  const [armando, setArmando] = useState(false);     // formulario de la ficha abierto
  const fichaRef = useRef(ficha);
  useEffect(() => { fichaRef.current = ficha; }, [ficha]);
  const puente = usePuente(modo === "pruebas" || !!ficha);   // en cambios, cuando hay países (consulta las bases)
  const puenteVivo = puente?.hace != null && puente.hace < 90;
  const [conv, setConv] = useState(nuevoId);
  const [turnos, setTurnos] = useState([]);          // { pregunta, respuesta, modelo, tokens, herramientas, duracion_ms, created_at, cargando, error }
  const [texto, setTexto] = useState("");
  const [modal, setModal] = useState(null);
  const [voz, setVoz] = useState(false);            // conversación de voz abierta
  const [adj, setAdj] = useState([]);              // adjuntos de la próxima pregunta (preparados en el navegador)
  const [arrastre, setArrastre] = useState(false);
  const inputArchivos = useRef(null);
  const preparando = adj.some(a => a.preparando);
  const adjRef = useRef(adj);
  useEffect(() => { adjRef.current = adj; }, [adj]);
  // Chat escrito y voz funcionan como uno: lo que pasa por escrito se le avisa al agente de voz
  const [avisosVoz, setAvisosVoz] = useState([]);    // { id, texto, hablar }
  const vozActiva = useRef(false);
  useEffect(() => { vozActiva.current = voz; }, [voz]);
  const nAviso = useRef(0), nAdj = useRef(0);
  const avisarVoz = (texto, hablar = false) => { if (vozActiva.current) setAvisosVoz(as => [...as, { id:`aviso-${++nAviso.current}`, texto, hablar }]); };
  const agregarArchivos = (lista) => {
    const archivos = [...lista];                    // se copia: el selector se vacía enseguida
    for (const f of archivos) {
      const tmp = { id:`adj-${++nAdj.current}-${f.name}`, nombre:f.name, preparando:true };
      setAdj(as => [...as, tmp]);
      prepararAdjunto(f, { evidencia:true }).then(a => { setAdj(as => as.map(x => x.id === tmp.id ? a : x));
        if (!a.error) avisarVoz(`Acaban de adjuntar en el chat «${a.nombre}» (${a.tipo}${a.nota ? `, ${a.nota}` : ""}); está en la caja de texto, todavía sin enviar. Ya lo puedes leer con ver_adjuntos.`); });
    }
  };
  const [hilos, setHilos] = useState([]);
  const [seg, setSeg] = useState(0);
  const finRef = useRef(null);
  const cargando = turnos.some(t => t.cargando);

  const cargarHilos = useCallback(async () => {
    const { data } = await supabase.from("asesor_consultas").select("id,conversacion,pregunta,respuesta,modelo,tokens_entrada,tokens_salida,herramientas,duracion_ms,created_at,adjuntos,modo").order("created_at", { ascending:false }).limit(300);
    const g = new Map();
    (data || []).forEach(r => { const k = r.conversacion || `c-${r.id}`; if (!g.has(k)) g.set(k, []); g.get(k).push(r); });
    setHilos([...g.entries()].map(([id, rows]) => ({ id, rows: rows.slice().reverse(), ultima: rows[0] })).filter(h => modoDe(h.ultima) === modo));
  }, [modo]);
  useEffect(() => { const t = setTimeout(cargarHilos, 0); return () => clearTimeout(t); }, [cargarHilos]);
  useEffect(() => { finRef.current?.scrollIntoView({ behavior:"smooth", block:"end" }); }, [turnos]);
  useEffect(() => {                                   // segundos transcurridos mientras piensa
    if (!cargando) return;
    const t0 = Date.now(); const i = setInterval(() => setSeg(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => { clearInterval(i); setSeg(0); };
  }, [cargando]);
  useEffect(() => {                                   // Esc cierra el modal
    if (!modal) return;
    const k = e => { if (e.key === "Escape") setModal(null); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [modal]);

  // Una consulta al asesor (escrita o desde la voz): queda como turno del hilo y devuelve la respuesta
  const turnosRef = useRef(turnos);
  useEffect(() => { turnosRef.current = turnos; }, [turnos]);
  // Adjuntos que ya están en esta conversación (preguntas anteriores), listos para el modelo
  const adjuntosDeLaConversacion = () => turnosRef.current.flatMap(t => t.adjModelo || []);
  // Todo lo adjuntado en el chat: lo ya enviado y lo que espera en la caja de texto (para la voz)
  const todosLosAdjuntos = () => [...adjuntosDeLaConversacion().map(a => ({ ...a, enviado:true })),
    ...paraElModelo(adjRef.current.filter(a => !a.error && !a.preparando)).map(a => ({ ...a, enviado:false }))];
  const consultar = async (pregunta, desdeVoz = false, adjuntos = [], extra = []) => {
    const historial = turnosRef.current.filter(t => t.respuesta && !t.error).map(t => ({ pregunta:t.pregunta, respuesta:t.respuesta }));
    // nuevos primero; los anteriores (y los «extra» que manda la voz) como contexto, con tope total de imágenes
    const nuevos = paraElModelo(adjuntos);
    let quedan = Math.max(0, 8 - nuevos.reduce((n, a) => n + a.imagenes.length, 0));
    const contexto = [...extra, ...adjuntosDeLaConversacion()].map(a => { const imagenes = (a.imagenes || []).slice(0, quedan); quedan -= imagenes.length; return { ...a, imagenes, previo:true }; });
    setTurnos(ts => [...ts, { pregunta, modo, cargando:true, voz:desdeVoz, created_at:new Date().toISOString(), adjModelo: nuevos, adjuntos: adjuntos.map(a => ({ nombre:a.nombre, tipo:a.tipo, destino:a.destino })) }]);
    turnosRef.current = [...turnosRef.current, { pregunta, adjModelo: nuevos, cargando:true, voz:desdeVoz }];   // la voz lo ve ya, sin esperar al render
    if (!desdeVoz) avisarVoz(`Por escrito preguntaron: «${pregunta.slice(0, 300)}»${adjuntos.length ? `, con ${adjuntos.length} adjunto${adjuntos.length === 1 ? "" : "s"}: ${adjuntos.map(a => a.nombre).join(", ")}` : ""}. El asesor lo está analizando en segundo plano (puede tardar unos minutos). Los adjuntos ya los puedes leer con ver_adjuntos.`);
    // 1) cada original se guarda donde va (Documentación oficial ePRAC o Conocimiento abstracto)
    const meta = [];
    for (const a of adjuntos) {
      try { meta.push(await guardarAdjunto(a, { pregunta, perfil: profile })); }
      catch (e) { meta.push({ nombre:a.nombre, tipo:a.tipo, destino:a.destino, error:e.message }); }
    }
    // 2) el asesor responde viendo los adjuntos
    //    corre en segundo plano: la función devuelve el trabajo y aquí se sigue su avance
    const marcarFase = fase => setTurnos(ts => { const i = ts.findLastIndex(t => t.cargando && t.pregunta === pregunta); return i < 0 ? ts : ts.map((t, k) => k === i ? { ...t, fase } : t); });
    const inicio = await supabase.functions.invoke("asesor", { body:{ pregunta, historial, conversacion:conv, modo, ficha: fichaRef.current || undefined, segundo_plano:true,
      adjuntos: [...nuevos, ...contexto], adjuntos_meta: meta.filter(m => !m.error) } });
    const { data, error } = inicio.error || inicio.data?.error || !inicio.data?.trabajo_id
      ? { data: inicio.data, error: inicio.error || (inicio.data?.error ? null : { message:"El asesor no devolvió el análisis." }) }
      : await seguirTrabajo(inicio.data.trabajo_id, marcarFase);
    const fallo = error || data?.error;
    setTurnos(ts => { const i = ts.findLastIndex(t => t.cargando && t.pregunta === pregunta); return ts.map((t, k) => k !== i ? t : fallo
      ? { ...t, cargando:false, adjuntos: meta, adjModelo: nuevos, error: data?.error || error?.message || "No se pudo consultar al asesor." }
      : { ...t, cargando:false, adjuntos: meta, adjModelo: nuevos, ...data, modo: data?.modo || t.modo }); });
    cargarHilos();
    if (!desdeVoz) { const x = data?.respuesta || {};
      avisarVoz(fallo ? `El asesor no pudo responder la pregunta escrita «${pregunta.slice(0, 200)}»: ${data?.error || error?.message || "error"}.`
        : `Ya llegó la respuesta del asesor a la pregunta escrita «${pregunta.slice(0, 200)}»: ${modo === "pruebas" ? "resultado de la prueba" : "veredicto"} ${x.veredicto}. ${String(x.resumen || "").slice(0, 500)} Recomendación: ${String(x.recomendacion || "").slice(0, 300)}`, true); }
    return fallo ? null : data?.respuesta;
  };
  const enviar = async (q = texto) => {
    const listos = adj.filter(a => !a.error && !a.preparando);
    const pregunta = q.trim() || (listos.length ? (modo === "pruebas" ? "Esto es lo que envié: ¿llegó y, si no, qué falló?" : "Analiza los archivos adjuntos: ¿qué muestran y qué implican para el WMS?") : "");
    if (!pregunta || cargando || preparando) return;
    setTexto(""); setAdj([]);
    await consultar(pregunta, false, listos);
  };
  const abrirHilo = h => { if (cargando) return; setConv(h.id); setModal(null); setArmando(false);
    setFicha([...h.rows].reverse().find(r => r.respuesta?.ficha)?.respuesta.ficha || null);
    setTurnos(h.rows.map(r => ({ id:r.id, pregunta:r.pregunta, modo:r.modo || "cambios", respuesta:r.respuesta, modelo:r.modelo, tokens:{ entrada:r.tokens_entrada, salida:r.tokens_salida }, herramientas:r.herramientas, duracion_ms:r.duracion_ms, created_at:r.created_at, adjuntos:r.adjuntos || [] })));
    rehidratarAdjuntos(h); };
  // Texto de los adjuntos de una conversación guardada: el análisis de Conocimiento abstracto o la solicitud procesada
  const rehidratarAdjuntos = async (h) => {
    const metas = h.rows.flatMap(r => (r.adjuntos || []).map(m => ({ ...m, consulta:r.id })));
    if (!metas.length) return;
    const idsAbs = metas.filter(m => m.destino === "abstracto" && m.ref).map(m => m.ref), idsOf = metas.filter(m => m.destino === "oficial" && m.ref).map(m => m.ref);
    const [abs, ofi] = await Promise.all([
      idsAbs.length ? supabase.from("asesor_abstracto").select("id,titulo,contenido,resultado").in("id", idsAbs) : { data: [] },
      idsOf.length ? supabase.from("eprac_cargas").select("id,nombre,estado,mensaje,solicitud_id").in("id", idsOf) : { data: [] }]);
    const sids = (ofi.data || []).map(c => c.solicitud_id).filter(Boolean);
    const { data: sols } = sids.length ? await supabase.from("solicitudes_cambio").select("id,titulo,como,necesito,para,situacion_actual,descripcion").in("id", sids) : { data: [] };
    const textoDe = (m) => {
      if (m.destino === "evidencia") return m.texto || "(evidencia de la consulta; no se guardó el archivo)";
      const a = (abs.data || []).find(x => x.id === m.ref);
      if (a) { const r = a.resultado || {}; return [r.resumen && `Resumen: ${r.resumen}`, r.texto_extraido && `Texto: ${r.texto_extraido}`, a.contenido].filter(Boolean).join("\n").slice(0, 15000); }
      const c = (ofi.data || []).find(x => x.id === m.ref), s = c && (sols || []).find(x => x.id === c.solicitud_id);
      if (s) return [`Solicitud «${s.titulo}»`, s.como && `Como: ${s.como}`, s.necesito && `Necesito: ${s.necesito}`, s.para && `Para: ${s.para}`, s.situacion_actual && `Situación actual: ${s.situacion_actual}`, s.descripcion && `Cambio: ${s.descripcion}`].filter(Boolean).join("\n").slice(0, 15000);
      return c ? `(Documento en Documentación oficial ePRAC, estado ${c.estado}${c.mensaje ? `: ${c.mensaje}` : ""})` : "(el archivo ya no está guardado)";
    };
    setTurnos(ts => ts.map((t, i) => { const r = h.rows[i]; const ms = metas.filter(m => m.consulta === r?.id);
      return ms.length ? { ...t, adjModelo: ms.map(m => ({ nombre:m.nombre, tipo:m.tipo, nota:null, texto:textoDe(m), imagenes:[] })) } : t; }));
  };
  // «Agregar al banco de casos»: lleva la pregunta, la ficha y la evidencia; la causa real la escribe quien sabe la respuesta
  const alBanco = (t) => {
    const evidencia = (t.adjuntos || []).filter(a => a.texto).map(a => ({ nombre:a.nombre, tipo:a.tipo, texto:a.texto }));
    const delModelo = evidencia.length ? [] : (t.adjModelo || []).filter(a => a.texto).map(a => ({ nombre:a.nombre, tipo:a.tipo, texto:a.texto }));
    sessionStorage.setItem("caso_desde_consulta", JSON.stringify({ modo:t.modo || modo, pregunta:t.pregunta, ficha:t.respuesta?.ficha || fichaRef.current || null,
      adjuntos:[...evidencia, ...delModelo], consultas_excluidas: turnos.filter(x => x.id).map(x => x.id), fuente:`Consulta ${t.id} del asesor` }));
    irA("casos");
  };
  const nueva = () => { if (cargando) return; setConv(nuevoId()); setTurnos([]); setTexto(""); setAdj([]); setFicha(null); setArmando(true); };
  // pruebas: arranca con el objetivo · cambios: abre el chat para describir el cambio
  const iniciar = ({ descripcion, ...f }) => { setFicha(f); fichaRef.current = f; setArmando(false);
    const listos = adj.filter(a => !a.error && !a.preparando);
    const nota = listos.length ? ` Revisa los ${listos.length === 1 ? "archivos adjuntos" : `${listos.length} archivos adjuntos`} como parte del contexto.` : "";
    if (modo === "pruebas") { setAdj([]); consultar(`Prueba ${f.tipo.toLowerCase()} para ${f.cliente}. Objetivo: ${f.objetivo}${nota}`, false, listos); }
    else if (descripcion || listos.length) { setAdj([]); consultar(descripcion || "Analiza los archivos adjuntos: ¿qué cambio describen, qué implican para el WMS y cómo afectan a QA y a producción?", false, listos); } };
  const cancelarFicha = () => { setArmando(false); setAdj([]); };
  // Zona de adjuntos de los formularios iniciales (mismos adjuntos que el chat)
  const zonaAdj = <ZonaAdjuntos adj={adj} setAdj={setAdj} onAgregar={agregarArchivos} fijo={modo === "pruebas"}/>;
  const sinFicha = !ficha && !turnos.length;   // se empieza con «Iniciar prueba» / «Iniciar solicitud»
  // «Generar solicitud»: el asesor redacta los campos del machote de ePRAC y el navegador arma el Word
  const [generando, setGenerando] = useState(false);
  const respondidos = turnos.filter(t => t.respuesta && !t.error);
  const botonSolicitud = (estilo = {}) => <button onClick={generarSolicitud} disabled={generando || cargando} title="Redacta la solicitud de cambio para ePRAC (Word, formato oficial) con lo conversado"
    style={{ display:"inline-flex", alignItems:"center", gap:7, fontSize:12.5, fontWeight:600, color:"#fff", background: generando || cargando ? "#9ca3af" : "#111827", border:"none", borderRadius:7, padding:"7px 12px", cursor: generando || cargando ? "default" : "pointer", fontFamily:DESIGN.font, ...estilo }}><Icono n="documento" t={15}/>{generando ? "Generando…" : "Generar solicitud"}</button>;
  const generarSolicitud = async () => {
    if (generando || cargando || !respondidos.length) return;
    setGenerando(true);
    try {
      const { data, error } = await supabase.functions.invoke("asesor", { body:{ accion:"generar_solicitud", modo:"cambios", conversacion:conv, ficha:fichaRef.current || undefined,
        historial: respondidos.map(t => ({ pregunta:t.pregunta, respuesta:t.respuesta })) } });
      if (error || data?.error) throw new Error(data?.error || error.message);
      await descargarSolicitud(data);
    } catch (e) { alert(`No se pudo generar la solicitud: ${e.message}`); }
    finally { setGenerando(false); }
  };
  // Eliminar una conversación (permiso asesor.conversaciones.eliminar): sus consultas también salen de la base de conocimiento del asesor
  const eliminarHilo = async (h) => {
    if (!isAdmin) return;
    if (!confirm(`¿Eliminar esta conversación (${h.rows.length} mensaje${h.rows.length === 1 ? "" : "s"})?\n\nTambién se quita de la base de conocimiento: el asesor ya no podrá usarla para no repetir ese análisis.`)) return;
    const ids = h.rows.map(r => r.id).filter(Boolean);
    const { error } = await supabase.from("asesor_consultas").delete().in("id", ids);
    if (error) { alert(`No se pudo eliminar: ${error.message}`); return; }
    await supabase.from("asesor_docs").delete().in("id", ids.map(id => `consulta:${id}`));
    if (h.id === conv) nueva();
    cargarHilos();
  };

  return <div style={{ display:"grid", gridTemplateColumns:"minmax(0, 1fr) 290px", gap:16, alignItems:"start" }}>
    <style>{`@keyframes asesorPunto { 0%,80%,100% { opacity:.25 } 40% { opacity:1 } } .asesor-ejemplo:hover { border-color:#9ca3af !important; background:#f9fafb !important; } .asesor-hilo:hover { background:#f9fafb !important; }`}</style>
    <div style={{ background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:10, display:"flex", flexDirection:"column", height:"calc(100vh - 124px)", minHeight:480, overflow:"hidden" }}>
      <div style={{ display:"flex", gap:8, alignItems:"center", flexWrap:"wrap", padding:"10px 12px", borderBottom:`1px solid ${DESIGN.border}`, background:"#fff", minHeight:50 }}>
        <span style={{ fontSize:13, fontWeight:600, color:"#111827", whiteSpace:"nowrap" }}>{ficha?.tipo ? `Prueba ${ficha.tipo.toLowerCase()} · ${ficha.cliente}` : turnos.length ? (turnos[0].pregunta.length > 70 ? turnos[0].pregunta.slice(0, 70) + "…" : turnos[0].pregunta) : "Nueva conversación"}</span>
        {(modo === "pruebas" || ficha) && <>
          <span title={puente?.equipo ? `Puente de datos en ${puente.equipo}` : "Puente de datos"} style={{ display:"inline-flex", alignItems:"center", gap:6, fontSize:12, fontWeight:500, color:"#374151", border:"1px solid #e5e7eb", borderRadius:999, padding:"3px 10px" }}>
            <span style={{ width:7, height:7, borderRadius:"50%", background: puente == null ? "#9ca3af" : puenteVivo ? "#16a34a" : "#dc2626" }}/>{puente == null ? "Revisando conexión…" : puenteVivo ? "Conectado a las bases (QA y PROD)" : "Sin conexión a las bases"}</span>
          {ficha?.paises && <span title="Países que afecta la solicitud" style={{ fontSize:12, color:"#374151", background:"#f9fafb", border:"1px solid #e5e7eb", borderRadius:7, padding:"3px 9px", whiteSpace:"nowrap" }}>{ficha.paises.join(" · ")}</span>}
          {ficha?.objetivo && <span title={`Objetivo: ${ficha.objetivo}`} style={{ fontSize:12, color:"#6b7280", background:"#f9fafb", border:"1px solid #e5e7eb", borderRadius:7, padding:"3px 9px", maxWidth:300, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{ficha.objetivo}</span>}
        </>}
        {modo === "cambios" && respondidos.length > 0 && botonSolicitud({ marginLeft:"auto" })}
        {!voz && puedeVoz && <button onClick={() => { setAvisosVoz([]); setVoz(true); }} title="Conversación de voz en tiempo real con el asesor (micrófono)"
          style={{ marginLeft: modo === "cambios" && respondidos.length > 0 ? 0 : "auto", display:"inline-flex", alignItems:"center", gap:7, fontSize:12.5, fontWeight:600, color:"#111827", background:"#fff", border:"1px solid #d1d5db", borderRadius:7, padding:"6px 12px", cursor:"pointer", fontFamily:DESIGN.font }}><Icono n="microfono" t={15}/>Hablar con el asesor</button>}
      </div>
      {(modo === "pruebas" || ficha) && puente && !puenteVivo && <div style={{ fontSize:12, color:"#4b5563", background:"#f9fafb", borderBottom:"1px solid #e5e7eb", padding:"7px 14px", lineHeight:1.5 }}>
        El puente de datos no está encendido{puente.hace != null ? ` (último latido hace ${Math.round(puente.hace / 60)} min${puente.equipo ? ` en ${puente.equipo}` : ""})` : ""}: el asesor responderá con lo que sabe, sin consultar las bases. Se enciende con <code>node worker/puente.js</code> en un equipo de la red de OLO (el despachador lo relanza solo en máximo 5 minutos).</div>}
      {voz && <AsesorVoz onConsultar={q => consultar(q, true, [], todosLosAdjuntos().filter(a => !a.enviado))} obtenerAdjuntos={todosLosAdjuntos} obtenerContexto={() => ({ modo, ficha: fichaRef.current, turnos: turnosRef.current })} avisos={avisosVoz} onCerrar={() => setVoz(false)}/>}
      <div style={{ flex:1, overflowY:"auto", padding:"18px 18px 8px", display:"flex", flexDirection:"column", gap:14 }}>
        {!turnos.length && <div style={{ margin:"auto 0", textAlign:"center", color:DESIGN.muted }}>
          <div style={{ width:44, height:44, borderRadius:10, border:"1px solid #e5e7eb", display:"grid", placeItems:"center", margin:"0 auto", color:"#111827" }}><Icono n={modo} t={22}/></div>
          <div style={{ fontSize:18, fontWeight:650, color:"#111827", marginTop:14, letterSpacing:"-0.01em" }}>{sk.pregunta}</div>
          <div style={{ fontSize:13, color:"#6b7280", marginTop:6, lineHeight:1.6, maxWidth:600, marginInline:"auto" }}>{sk.sub}</div>
          {!ficha ? (armando
            ? (modo === "pruebas" ? <FichaPrueba onIniciar={iniciar} onCancelar={cancelarFicha} adjuntos={zonaAdj} preparando={preparando} hayAdj={adj.some(a => !a.error)}/> : <FichaCambios onIniciar={iniciar} onCancelar={cancelarFicha} adjuntos={zonaAdj} preparando={preparando} hayAdj={adj.some(a => !a.error)}/>)
            : <button onClick={() => setArmando(true)} style={{ ...btn, marginTop:24, color:"#fff", background:"#111827", padding:"11px 22px", fontSize:14, display:"inline-flex", alignItems:"center", gap:8 }}><Icono n={modo} t={17}/>{modo === "pruebas" ? "Iniciar prueba" : "Iniciar solicitud"}</button>)
          : modo === "cambios" && <>
          <div style={{ fontSize:10.5, fontWeight:600, color:"#9ca3af", letterSpacing:"0.08em", textTransform:"uppercase", margin:"26px 0 8px" }}>Ejemplos</div>
          <div style={{ display:"grid", gap:6, maxWidth:600, marginInline:"auto" }}>
            {sk.ejemplos.map(x => <button key={x} onClick={() => enviar(x)} className="asesor-ejemplo" style={{ textAlign:"left", fontSize:13, color:"#374151", background:"#fff", border:"1px solid #e5e7eb", borderRadius:8, padding:"10px 14px", cursor:"pointer", fontFamily:DESIGN.font, lineHeight:1.45 }}>{x}</button>)}
          </div></>}
        </div>}
        {turnos.map((t, i) => <Fragment key={i}>
          <div style={{ alignSelf:"flex-end", maxWidth:"75%", background:"#111827", color:"#fff", borderRadius:"12px 12px 3px 12px", padding:"9px 13px", fontSize:13.5, lineHeight:1.5, whiteSpace:"pre-wrap" }}>{t.pregunta}
            {t.adjuntos?.length > 0 && <div style={{ display:"grid", gap:3, marginTop:6, whiteSpace:"normal" }}>{t.adjuntos.map((a, k) => <div key={k} style={{ fontSize:11.5, background:"rgba(255,255,255,0.16)", borderRadius:6, padding:"3px 7px" }}>
              <span style={{ display:"inline-grid", verticalAlign:"-2px", marginRight:4 }}><Icono n="clip" t={12}/></span>{a.nombre} <span style={{ opacity:0.85 }}>→ {a.destino === "evidencia" ? (t.cargando ? "leyendo como evidencia…" : "evidencia de la consulta") : a.error ? `no se guardó: ${a.error}` : t.cargando && !a.ref ? `guardando (${DESTINOS[a.destino]})…` : `guardado (${DESTINOS[a.destino]})`}</span></div>)}</div>}
          </div>
          {t.cargando ? <div style={{ alignSelf:"flex-start", maxWidth:"80%", background:DESIGN.sunken, border:`1px solid ${DESIGN.border}`, borderRadius:"14px 14px 14px 4px", padding:"10px 14px", fontSize:13, color:DESIGN.inkSoft }}>
              <span style={{ fontWeight:600, color:"#111827" }}>Asesor</span> {SKINS[t.modo || "cambios"].pensando}
              <span style={{ marginLeft:4 }}>{[0, 1, 2].map(k => <span key={k} style={{ animation:`asesorPunto 1.2s ${k * 0.2}s infinite` }}>•</span>)}</span>
              <span style={{ marginLeft:8, fontSize:11.5, color:DESIGN.muted }}>{seg < 60 ? `${seg} s` : `${Math.floor(seg / 60)} min ${seg % 60} s`}</span>
              {t.fase && <div style={{ fontSize:12, color:"#374151", marginTop:5 }}>{t.fase}</div>}
              {seg > 20 && <div style={{ fontSize:11.5, color:DESIGN.muted, marginTop:4 }}>Análisis a fondo en segundo plano: puede tardar unos minutos. Si sales de esta pantalla sigue corriendo y queda en «Conversaciones».</div>}
            </div>
            : t.error ? <div style={{ alignSelf:"flex-start", maxWidth:"80%", background:"#fef2f2", border:"1px solid #fecaca", borderRadius:"14px 14px 14px 4px", padding:"10px 14px", fontSize:13, color:"#991b1b" }}>{t.error}</div>
            : <Burbuja t={t} onVer={() => setModal(t)} perfil={profile} alBanco={puede("asesor.casos") ? () => alBanco(t) : null}/>}
        </Fragment>)}
        <div ref={finRef}/>
      </div>
      {!sinFicha && adj.length > 0 && <div style={{ borderTop:`1px solid ${DESIGN.border}`, padding:"8px 12px 0" }}><ListaAdjuntos adj={adj} setAdj={setAdj} fijo={modo === "pruebas"}/></div>}
      {!sinFicha && <div onDragOver={e => { e.preventDefault(); setArrastre(true); }} onDragLeave={() => setArrastre(false)} onDrop={e => { e.preventDefault(); setArrastre(false); agregarArchivos(e.dataTransfer.files); }}
        style={{ borderTop:`1px solid ${DESIGN.border}`, padding:"10px 12px", display:"flex", gap:8, alignItems:"flex-end", background: arrastre ? "#f3f4f6" : "#fff" }}>
        <button onClick={() => inputArchivos.current?.click()} disabled={cargando} title={`Adjuntar fotos, capturas, videos cortos, PDF, Word, Excel (p. ej. los registros de una prueba) o correos (hasta ${MAX_MB} MB c/u). También puedes arrastrarlos o pegar una captura.`}
          style={{ ...btn, background:"#fff", border:"1px solid #d1d5db", color:"#4b5563", padding:"8px 9px", display:"grid", placeItems:"center" }} aria-label="Adjuntar archivos"><Icono n="clip" t={18}/></button>
        <input ref={inputArchivos} type="file" multiple accept="image/*,video/*,.pdf,.docx,.xlsx,.xlsm,.txt,.eml,.md,.csv" style={{ display:"none" }} onChange={e => { agregarArchivos(e.target.files); e.target.value = ""; }}/>
        <textarea value={texto} onChange={e => setTexto(e.target.value)} rows={Math.min(5, Math.max(1, texto.split("\n").length))}
          onPaste={e => { const imgs = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith("image/")); if (imgs.length) { e.preventDefault(); agregarArchivos(imgs.map((f, i) => new File([f], `captura-${Date.now()}-${i}.png`, { type:f.type }))); } }}
          onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); enviar(); } }}
          placeholder={turnos.length ? (modo === "pruebas" ? "Sigue con la prueba: pega lo que enviaste, otro número, «¿y en PROD?»… (Enter para enviar)" : "Repregunta o afina el cambio… (Enter para enviar, Shift+Enter para salto de línea)") : sk.placeholder}
          style={{ flex:1, boxSizing:"border-box", fontSize:14, fontFamily:DESIGN.font, padding:"9px 12px", border:"1px solid #d1d5db", borderRadius:8, resize:"none", lineHeight:1.45, outline:"none" }}/>
        <button onClick={() => enviar()} disabled={cargando || preparando || (!texto.trim() && !adj.some(a => !a.error))} style={{ ...btn, color:"#fff", background: cargando || preparando || (!texto.trim() && !adj.some(a => !a.error)) ? "#9ca3af" : "#111827", padding:"9px 16px", display:"inline-flex", alignItems:"center", gap:6 }}>{cargando ? "…" : preparando ? "Preparando…" : <>Enviar <Icono n="enviar" t={15}/></>}</button>
      </div>}
    </div>

    <aside style={{ background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:10, padding:"12px", position:"sticky", top:80, maxHeight:"calc(100vh - 124px)", overflowY:"auto" }}>
      <button onClick={nueva} disabled={cargando} style={{ ...btn, width:"100%", color:"#fff", background:"#111827", marginBottom:14, display:"flex", alignItems:"center", justifyContent:"center", gap:6, padding:"8px 13px" }}><Icono n="mas" t={15}/>{modo === "pruebas" ? "Nueva prueba" : "Nueva solicitud"}</button>
      <div style={{ fontSize:10.5, fontWeight:600, color:"#9ca3af", letterSpacing:"0.08em", textTransform:"uppercase", padding:"0 6px", marginBottom:6 }}>Conversaciones</div>
      {!hilos.length && <div style={{ fontSize:12.5, color:DESIGN.muted }}>Todavía no hay conversaciones.</div>}
      {hilos.map(h => { const v = veredictoDe(h.ultima), activo = h.id === conv;
        return <div key={h.id} style={{ position:"relative" }}>
        {isAdmin && <button onClick={() => eliminarHilo(h)} title="Eliminar conversación: también sale de la memoria del asesor"
          aria-label="Eliminar conversación" style={{ position:"absolute", right:4, top:8, zIndex:1, background:"none", border:"none", color:"#9ca3af", cursor:"pointer", padding:2, display:"grid" }}><Icono n="basura" t={14}/></button>}
        <button onClick={() => abrirHilo(h)} className="asesor-hilo" style={{ display:"block", width:"100%", textAlign:"left", background: activo ? "#f3f4f6" : "#fff", border:"none", borderRadius:7, padding:"9px 24px 9px 8px", marginBottom:2, cursor:"pointer", fontFamily:DESIGN.font }}>
          <div style={{ fontSize:12.5, color:DESIGN.ink, lineHeight:1.35, overflow:"hidden", display:"-webkit-box", WebkitLineClamp:2, WebkitBoxOrient:"vertical", fontWeight: activo ? 700 : 400 }}>{h.rows[0].pregunta}</div>
          <div style={{ fontSize:11, marginTop:4, display:"flex", alignItems:"center", gap:5, flexWrap:"wrap" }}><span style={{ width:6, height:6, borderRadius:"50%", background:v.color, flex:"none" }}/><span style={{ color:"#374151", fontWeight:600 }}>{v.label}</span> <span style={{ color:"#9ca3af" }}>· {h.rows.length > 1 ? `${h.rows.length} mensajes · ` : ""}{fecha(h.ultima.created_at)}</span></div>
        </button></div>; })}
    </aside>

    {modal && <div onClick={() => setModal(null)} style={{ position:"fixed", inset:0, background:"rgba(15,23,42,.45)", zIndex:900, display:"flex", alignItems:"flex-start", justifyContent:"center", padding:"4vh 16px", overflowY:"auto" }}>
      <div onClick={e => e.stopPropagation()} style={{ width:"min(1000px, 100%)", background:"#fff", borderRadius:14, boxShadow:"0 24px 60px rgba(15,23,42,.3)", padding:"6px 8px 12px" }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"8px 12px 0" }}>
          <span style={{ fontSize:11, fontWeight:600, color:"#6b7280", letterSpacing:"0.08em", textTransform:"uppercase" }}>{esPrueba(modal) ? "Resultado de la prueba" : "Análisis completo"}</span>
          <span style={{ display:"flex", gap:10, alignItems:"center" }}>{!esPrueba(modal) && modal.respuesta && botonSolicitud()}
          <button onClick={() => setModal(null)} title="Cerrar (Esc)" style={{ background:"none", border:"none", fontSize:18, color:DESIGN.muted, cursor:"pointer" }}>✕</button></span>
        </div>
        {esPrueba(modal) ? <ResultadoPrueba r={modal}/> : <Resultado r={modal} onVerSolicitud={id => { setModal(null); onVerSolicitud(id); }}/>}
        {!esPrueba(modal) && modal.respuesta && <div style={{ display:"flex", justifyContent:"flex-end", padding:"12px 12px 2px" }}>{botonSolicitud({ padding:"9px 16px", fontSize:13.5 })}</div>}
      </div>
    </div>}
  </div>;
}

// Respuesta del asesor como burbuja: veredicto, resumen y recomendación; el resto en el modal
// Transcripción (OCR) e interpretación de cada adjunto-evidencia
function EvidenciaLeida({ items }) {
  return <details style={{ marginTop:8, border:`1px solid ${DESIGN.border}`, borderRadius:8, background:"#fafafa" }}>
    <summary style={{ cursor:"pointer", fontSize:12.5, fontWeight:600, color:"#374151", padding:"7px 10px", display:"flex", alignItems:"center", gap:6 }}>
      <Icono n="clip" t={13}/>Lo que leí en {items.length === 1 ? "el adjunto" : `los ${items.length} adjuntos`}</summary>
    <div style={{ display:"grid", gap:10, padding:"2px 12px 10px" }}>
      {items.map((e, i) => <div key={i} style={{ fontSize:12.5, lineHeight:1.5, color:DESIGN.inkSoft }}>
        <div style={{ fontWeight:600, color:DESIGN.ink, marginBottom:3 }}>{e.nombre}</div>
        <div style={{ whiteSpace:"pre-wrap", fontFamily:"ui-monospace, Consolas, monospace", fontSize:11.5, background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:6, padding:"6px 8px", color:"#374151" }}>{e.texto_leido}</div>
        <div style={{ marginTop:4 }}><b style={{ color:"#374151" }}>Interpretación: </b>{e.interpretacion}</div>
      </div>)}
    </div>
  </details>;
}

// Sigue un trabajo del asesor hasta que termine; si se queda quieto, pide que siga
async function seguirTrabajo(id, alAvanzar) {
  const t0 = Date.now(); let fase = null, empujado = 0;
  while (Date.now() - t0 < 15 * 60_000) {
    await new Promise(r => setTimeout(r, 2000));
    const { data: t, error } = await supabase.from("asesor_trabajos").select("estado,fase,resultado,error,actualizado_at").eq("id", id).maybeSingle();
    if (error || !t) continue;
    if (t.estado === "listo") return { data: t.resultado, error: null };
    if (t.estado === "error" || t.estado === "cancelado") return { data: { error: t.error || "El análisis se detuvo." }, error: null };
    if (t.fase !== fase) { fase = t.fase; alAvanzar(fase); }
    const quieto = Date.now() - new Date(t.actualizado_at).getTime();
    if (quieto > 50_000 && Date.now() - empujado > 45_000) { empujado = Date.now(); supabase.functions.invoke("asesor", { body:{ accion:"seguir", trabajo_id:id } }); }
  }
  return { data: { error: "El análisis está tardando más de lo normal: revisa en unos minutos en «Conversaciones»." }, error: null };
}

function Burbuja({ t, onVer, perfil, alBanco }) {
  const x = t.respuesta || {}, v = veredictoDe(t), prueba = esPrueba(t);
  return <div style={{ alignSelf:"flex-start", maxWidth:"82%", background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:"12px 12px 12px 3px", padding:"12px 15px" }}>
    <div style={{ display:"flex", gap:8, alignItems:"center", flexWrap:"wrap", marginBottom:6 }}>
      <span style={{ fontSize:12, fontWeight:600, color:"#111827" }}>{prueba ? "Asesor de pruebas" : "Asesor de cambios"}</span>
      <span style={{ display:"inline-flex", alignItems:"center", gap:6, fontSize:12, fontWeight:600, color:"#374151", border:"1px solid #e5e7eb", borderRadius:6, padding:"2px 9px" }}><span style={{ width:7, height:7, borderRadius:"50%", background:v.color }}/>{v.label}</span>
      {prueba && x.responsable && x.responsable !== "nadie" && <span style={{ fontSize:11.5, color:DESIGN.inkSoft }}>Lo resuelve: <b>{RESPONSABLE[x.responsable] || x.responsable}</b></span>}
    </div>
    {prueba && x.recorrido?.length > 0 && <div style={{ display:"flex", gap:4, flexWrap:"wrap", margin:"2px 0 8px" }}>{x.recorrido.map((e, i) => <span key={i} title={`${e.sistema}: ${e.detalle}`}
      style={{ fontSize:11.5, fontWeight:600, color:ESTADO_ETAPA[e.estado]?.color || DESIGN.muted, background:(ESTADO_ETAPA[e.estado]?.color || "#64748b") + "12", border:`1px solid ${(ESTADO_ETAPA[e.estado]?.color || "#64748b")}40`, borderRadius:6, padding:"2px 8px" }}>
      {ESTADO_ETAPA[e.estado]?.icono || "·"} {e.etapa}</span>)}</div>}
    {!prueba && x.por_ambiente?.length > 0 && <div style={{ display:"flex", gap:4, flexWrap:"wrap", margin:"2px 0 8px" }}>{x.por_ambiente.map((e, i) => <span key={i} title={e.impacto} style={{ display:"inline-flex", alignItems:"center", gap:5, fontSize:11.5, fontWeight:600, color:"#374151", background:"#f9fafb", border:"1px solid #e5e7eb", borderRadius:6, padding:"2px 8px" }}><span style={{ width:6, height:6, borderRadius:"50%", background: e.verificado ? "#16a34a" : "#9ca3af" }}/>{e.pais} · {e.ambiente}</span>)}</div>}
    {x.resumen && <div style={{ fontSize:13.5, color:DESIGN.ink, lineHeight:1.55 }}>{x.resumen}</div>}
    {prueba && x.informacion_necesaria?.length > 0 && <div style={{ fontSize:12.5, color:"#92400e", lineHeight:1.5, marginTop:8, background:"#fffbeb", border:"1px solid #fde68a", borderRadius:8, padding:"7px 10px" }}>
      <b>Para seguir, mándame:</b><ul style={{ margin:"3px 0 0", paddingLeft:18 }}>{x.informacion_necesaria.map((p, i) => <li key={i}>{p}</li>)}</ul></div>}
    {x.evidencia_adjuntos?.length > 0 && <EvidenciaLeida items={x.evidencia_adjuntos}/>}
    {x.recomendacion && <div style={{ fontSize:12.5, color:DESIGN.inkSoft, lineHeight:1.5, marginTop:8, background:v.bg, borderRadius:8, padding:"7px 10px" }}><b style={{ color:v.color }}>Recomendación: </b>{x.recomendacion}</div>}
    <div style={{ display:"flex", gap:10, alignItems:"center", flexWrap:"wrap", marginTop:9 }}>
      <button onClick={onVer} style={{ ...btn, fontSize:12, fontWeight:600, color:"#111827", background:"#fff", border:"1px solid #d1d5db", padding:"5px 12px" }}>{prueba ? "Ver evidencia completa" : "Ver análisis completo"}</button>
      <span style={{ fontSize:11, color:DESIGN.muted }}>
        {[prueba && x.consultas_bd?.length && `${x.consultas_bd.length} consultas a las bases`, prueba && x.causas_probables?.length && `${x.causas_probables.length} causas probables`, x.implicaciones?.length && `${x.implicaciones.length} implicaciones`, x.solicitudes_relacionadas?.length && `${x.solicitudes_relacionadas.length} precedentes`, x.fuentes?.length && `${x.fuentes.length} fuentes`, t.duracion_ms && `${Math.round(t.duracion_ms / 1000)} s`].filter(Boolean).join(" · ")}
      </span>
    </div>
    {t.id && <Valorar consultaId={t.id} perfil={perfil}/>}
    {t.id && alBanco && <button onClick={alBanco} title="Guardar este caso en el banco de casos para medir la precisión del asesor (necesitas la causa real)"
      style={{ marginTop:6, background:"none", border:"none", padding:0, fontSize:11.5, color:DESIGN.muted, cursor:"pointer", textDecoration:"underline", fontFamily:DESIGN.font }}>Agregar al banco de casos</button>}
  </div>;
}

// Botón de corrección: ¿te sirvió la respuesta? Lo que se escriba aquí lo toma en cuenta el asesor
// en las próximas consultas parecidas (asesor_valoraciones → asesor_docs tipo «correccion»).
function Valorar({ consultaId, perfil }) {
  const [v, setV] = useState(undefined);            // undefined: cargando · null: sin valorar · { util, comentario }
  const [abierto, setAbierto] = useState(false);
  const [util, setUtil] = useState(null);
  const [texto, setTexto] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    let vivo = true;
    supabase.auth.getUser().then(({ data }) => data.user && supabase.from("asesor_valoraciones").select("util,comentario").eq("consulta_id", consultaId).eq("user_id", data.user.id).maybeSingle()
      .then(({ data: d }) => { if (vivo) setV(d || null); }));
    return () => { vivo = false; };
  }, [consultaId]);
  const elegir = (u) => { setUtil(u); setTexto(v?.util === u ? v.comentario || "" : ""); setAbierto(true); setError(null); };
  const guardar = async () => {
    setGuardando(true); setError(null);
    const { data: { user } } = await supabase.auth.getUser();
    const fila = { consulta_id:consultaId, user_id:user.id, usuario:perfil?.nombre || perfil?.email || null, util, comentario:texto.trim() || null };
    const { error: e } = await supabase.from("asesor_valoraciones").upsert(fila, { onConflict:"consulta_id,user_id" });
    setGuardando(false);
    if (e) { setError(e.message); return; }
    setV({ util, comentario:fila.comentario }); setAbierto(false);
  };
  if (v === undefined) return null;
  const boton = (u) => { const activo = (abierto ? util : v?.util) === u;
    return <button onClick={() => elegir(u)} title={u ? "La respuesta me sirvió" : "La respuesta estuvo mal o le faltó algo"} aria-label={u ? "Útil" : "No útil"}
      style={{ display:"grid", placeItems:"center", width:28, height:26, borderRadius:6, cursor:"pointer", border:`1px solid ${activo ? "#111827" : "#e5e7eb"}`, background: activo ? "#111827" : "#fff", color: activo ? "#fff" : "#6b7280" }}>
      <Icono n={u ? "util" : "noUtil"} t={14}/></button>; };
  return <div style={{ marginTop:10, paddingTop:9, borderTop:"1px solid #f3f4f6" }}>
    <div style={{ display:"flex", alignItems:"center", gap:6, flexWrap:"wrap" }}>
      <span style={{ fontSize:11.5, color:"#6b7280", marginRight:2 }}>{v && !abierto ? (v.util ? "Marcaste esta respuesta como útil." : "Marcaste que estuvo mal o incompleta.") : "¿Te sirvió esta respuesta?"}</span>
      {boton(true)}{boton(false)}
      {v?.comentario && !abierto && <span style={{ fontSize:11.5, color:"#374151", flex:"1 1 200px" }} title={v.comentario}>Tu corrección: «{v.comentario.length > 90 ? v.comentario.slice(0, 90) + "…" : v.comentario}» · el asesor la tendrá en cuenta.</span>}
    </div>
    {abierto && <div style={{ marginTop:8, display:"grid", gap:6 }}>
      <textarea value={texto} onChange={e => setTexto(e.target.value)} rows={3} maxLength={4000} autoFocus
        placeholder={util ? "Opcional: qué estuvo bien o qué agregarías…" : "¿Qué estuvo mal o qué faltó? Ej.: la tabla correcta es…, en PROD el parámetro está en…, ese error lo resuelve…"}
        style={{ width:"100%", boxSizing:"border-box", fontSize:13, fontFamily:DESIGN.font, padding:"8px 10px", border:"1px solid #d1d5db", borderRadius:7, resize:"vertical", lineHeight:1.45, outline:"none" }}/>
      <div style={{ display:"flex", gap:8, alignItems:"center", justifyContent:"flex-end" }}>
        <span style={{ fontSize:11.5, color: error ? "#b91c1c" : "#9ca3af", marginRight:"auto" }}>{error || "Lo que escribas se guarda como corrección: el asesor la consulta en las preguntas parecidas."}</span>
        <button onClick={() => setAbierto(false)} style={{ ...btn, fontWeight:600, color:"#374151", background:"#fff", border:"1px solid #d1d5db" }}>Cancelar</button>
        <button onClick={guardar} disabled={guardando || (!util && !texto.trim())} title={!util && !texto.trim() ? "Cuéntale al asesor qué estuvo mal" : ""}
          style={{ ...btn, color:"#fff", background: guardando || (!util && !texto.trim()) ? "#9ca3af" : "#111827" }}>{guardando ? "Guardando…" : "Guardar"}</button>
      </div>
    </div>}
  </div>;
}

const ESTADO_ETAPA = { ok:{ icono:"✓", color:"#15803d", label:"OK" }, error:{ icono:"✕", color:"#b91c1c", label:"Error" }, pendiente:{ icono:"…", color:"#b45309", label:"Pendiente" },
  no_encontrado:{ icono:"∅", color:"#b91c1c", label:"No encontrado" }, no_verificado:{ icono:"?", color:"#64748b", label:"Sin verificar" } };
// «Iniciar prueba»: tres preguntas que orientan al agente (no lo limitan: sigue buscando en todas las bases)
const OPCIONES_FICHA = {
  tipo:    { label:"Tipo de prueba", ops:["Técnica", "Funcional"], ayuda:{ "Técnica":"¿El sistema mueve bien los datos? Interfaces, tablas, estructura, logs: el asesor sigue el flujo del dato hasta el punto de falla.",
    "Funcional":"¿El proceso de negocio hace lo que debe? Pasos, pantallas y resultado esperado: el asesor arma el escenario, ubica el paso que se desvía y ahí baja a lo técnico." } },
  cliente: { label:"Cliente",        ops:["EPA", "Cofersa", "OLO", "Comercializadoras"] },
};
function FichaPrueba({ onIniciar, onCancelar, adjuntos, preparando }) {
  const [v, setV] = useState({ tipo:"", cliente:"", objetivo:"" });
  const [otro, setOtro] = useState({ tipo:"", cliente:"" });
  const valor = k => (v[k] === "__otro" ? otro[k].trim() : v[k]);
  const listo = valor("tipo") && valor("cliente") && v.objetivo.trim().length >= 10 && !preparando;
  const campo = { width:"100%", boxSizing:"border-box", fontSize:13.5, fontFamily:DESIGN.font, padding:"8px 10px", border:"1px solid #d1d5db", borderRadius:7, color:DESIGN.ink, background:"#fff", outline:"none" };
  const etiqueta = (n, t) => <div style={{ fontSize:12.5, fontWeight:600, color:"#111827", marginBottom:6 }}><span style={{ color:"#9ca3af", marginRight:6 }}>{n}.</span>{t}</div>;
  return <form onSubmit={e => { e.preventDefault(); if (listo) onIniciar({ tipo:valor("tipo"), cliente:valor("cliente"), objetivo:v.objetivo.trim() }); }}
    style={{ textAlign:"left", maxWidth:560, margin:"24px auto 0", background:"#fff", border:"1px solid #e5e7eb", borderRadius:10, padding:"18px 20px", display:"grid", gap:16 }}>
    {Object.entries(OPCIONES_FICHA).map(([k, o], i) => <div key={k}>
      {etiqueta(i + 1, o.label)}
      <select value={v[k]} onChange={e => setV(x => ({ ...x, [k]:e.target.value }))} style={campo} autoFocus={i === 0}>
        <option value="" disabled>Selecciona…</option>
        {o.ops.map(x => <option key={x} value={x}>{x}</option>)}
        <option value="__otro">Otro…</option>
      </select>
      {v[k] === "__otro" && <input value={otro[k]} onChange={e => setOtro(x => ({ ...x, [k]:e.target.value }))} maxLength={80} autoFocus
        placeholder={k === "tipo" ? "¿De qué tipo de prueba se trata?" : "¿Qué cliente o compañía?"} style={{ ...campo, marginTop:6 }}/>}
      {o.ayuda?.[v[k]] && <div style={{ fontSize:11.5, color:"#6b7280", marginTop:5, lineHeight:1.45 }}>{o.ayuda[v[k]]}</div>}
    </div>)}
    <div>
      {etiqueta(3, "Describe el objetivo de la prueba")}
      <textarea value={v.objetivo} onChange={e => setV(x => ({ ...x, objetivo:e.target.value }))} rows={4} maxLength={2000}
        placeholder="Ej.: validar que las curvas de una expedición enviada desde SAP lleguen a eFlow y se confirmen de vuelta; o probar el cierre de pedidos con anulación parcial…" style={{ ...campo, resize:"vertical", lineHeight:1.5 }}/>
      <div style={{ fontSize:11.5, color:"#9ca3af", marginTop:4 }}>El asesor prioriza este cliente, pero busca en todas las bases y fuentes lo que sirva para la prueba.</div>
    </div>
    <div>
      {etiqueta(4, "Adjuntos (opcional)")}
      {adjuntos}
    </div>
    <div style={{ display:"flex", gap:8, justifyContent:"flex-end" }}>
      <button type="button" onClick={onCancelar} style={{ ...btn, color:"#374151", background:"#fff", border:"1px solid #d1d5db" }}>Cancelar</button>
      <button type="submit" disabled={!listo} style={{ ...btn, color:"#fff", background: listo ? "#111827" : "#9ca3af", cursor: listo ? "pointer" : "default" }}>Comenzar prueba</button>
    </div>
  </form>;
}

// Adjuntos preparados en el navegador: nombre, estado y dónde se guarda el original
function ListaAdjuntos({ adj, setAdj, fijo }) {
  return <div style={{ display:"flex", gap:6, flexWrap:"wrap" }}>
    {adj.map(a => <div key={a.id} style={{ display:"flex", gap:6, alignItems:"center", fontSize:12.5, background: a.error ? "#fef2f2" : DESIGN.sunken, border:`1px solid ${a.error ? "#fecaca" : DESIGN.border}`, borderRadius:8, padding:"4px 8px", maxWidth:420 }}>
      <span style={{ color:DESIGN.muted, display:"grid" }}><Icono n="clip" t={13}/></span>
      <span style={{ fontWeight:600, color:DESIGN.ink, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", maxWidth:170 }} title={a.nombre}>{a.nombre}</span>
      {a.preparando ? <span style={{ color:DESIGN.muted }}>preparando…</span>
        : a.error ? <span style={{ color:"#b91c1c" }}>{a.error}</span>
        : fijo ? <span style={{ color:DESIGN.muted }}>{a.nota ? `${a.nota} · ` : ""}evidencia de la prueba</span>
        : <><span style={{ color:DESIGN.muted }}>{a.nota || ""}</span>
            <select value={a.destino} onChange={e => setAdj(as => as.map(x => x.id === a.id ? { ...x, destino:e.target.value } : x))} title="Dónde se guarda el original"
              style={{ fontSize:11.5, padding:"1px 4px", border:`1px solid ${DESIGN.borderStrong}`, borderRadius:5, fontFamily:DESIGN.font }}>
              {Object.entries(DESTINOS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></>}
      <button type="button" onClick={() => setAdj(as => as.filter(x => x.id !== a.id))} title="Quitar" style={{ background:"none", border:"none", color:DESIGN.muted, cursor:"pointer", padding:0, fontSize:13 }}>✕</button>
    </div>)}
  </div>;
}
// Zona para arrastrar, pegar o elegir archivos en los formularios iniciales
const TIPOS_ADJ = "image/*,video/*,.pdf,.docx,.xlsx,.xlsm,.txt,.eml,.md,.csv";
function ZonaAdjuntos({ adj, setAdj, onAgregar, fijo }) {
  const ref = useRef(null);
  const [encima, setEncima] = useState(false);
  return <div style={{ display:"grid", gap:8 }}>
    <div role="button" tabIndex={0} onClick={() => ref.current?.click()} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ref.current?.click(); } }}
      onDragOver={e => { e.preventDefault(); setEncima(true); }} onDragLeave={() => setEncima(false)} onDrop={e => { e.preventDefault(); setEncima(false); onAgregar(e.dataTransfer.files); }}
      onPaste={e => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); onAgregar(fs.map((f, i) => f.name && f.name !== "image.png" ? f : new File([f], `captura-${Date.now()}-${i}.png`, { type:f.type }))); } }}
      style={{ display:"flex", alignItems:"center", gap:10, border:`1px dashed ${encima ? "#111827" : "#d1d5db"}`, background: encima ? "#f3f4f6" : "#fafafa", borderRadius:8, padding:"12px 14px", cursor:"pointer", outline:"none" }}>
      <span style={{ color:"#4b5563", display:"grid" }}><Icono n="clip" t={18}/></span>
      <span style={{ fontSize:12.5, color:"#4b5563", lineHeight:1.45 }}>Arrastra aquí documentos, imágenes o archivos, o haz clic para elegirlos.
        <span style={{ display:"block", fontSize:11.5, color:"#9ca3af" }}>Fotos, capturas, videos cortos, PDF, Word, Excel, correos o texto · hasta {MAX_MB} MB c/u · también puedes pegar una captura.</span>
        <span style={{ display:"block", fontSize:11.5, color:"#9ca3af" }}>{fijo ? "Son evidencia de la prueba: el asesor lee su texto e interpreta lo que muestran; no se guardan como conocimiento." : "Por defecto son evidencia de esta consulta (no se guardan); en cada archivo puedes elegir guardarlo como conocimiento."}</span></span>
    </div>
    <input ref={ref} type="file" multiple accept={TIPOS_ADJ} style={{ display:"none" }} onChange={e => { onAgregar(e.target.files); e.target.value = ""; }}/>
    {adj.length > 0 && <ListaAdjuntos adj={adj} setAdj={setAdj} fijo={fijo}/>}
  </div>;
}

// «Iniciar solicitud» (asesor de cambios): a qué países afecta. Con eso el asesor sabe qué bases consultar.
const PAISES = ["Costa Rica", "Venezuela", "Colombia"];
function FichaCambios({ onIniciar, onCancelar, adjuntos, preparando, hayAdj }) {
  const [sel, setSel] = useState([]);
  const [desc, setDesc] = useState("");
  const listo = sel.length > 0 && !preparando;

  const alternar = p => setSel(xs => xs.includes(p) ? xs.filter(x => x !== p) : [...xs, p]);
  return <form onSubmit={e => { e.preventDefault(); if (listo) onIniciar({ paises: PAISES.filter(p => sel.includes(p)), descripcion: desc.trim() }); }}
    style={{ textAlign:"left", maxWidth:520, margin:"24px auto 0", background:"#fff", border:"1px solid #e5e7eb", borderRadius:10, padding:"18px 20px", display:"grid", gap:14 }}>
    <div style={{ fontSize:12.5, fontWeight:600, color:"#111827" }}><span style={{ color:"#9ca3af", marginRight:6 }}>1.</span>¿A qué países afecta la solicitud?</div>
    <div style={{ display:"grid", gridTemplateColumns:"repeat(3, 1fr)", gap:8 }}>
      {PAISES.map(p => { const on = sel.includes(p);
        return <label key={p} style={{ display:"flex", alignItems:"center", gap:8, fontSize:13.5, color:DESIGN.ink, border:`1px solid ${on ? "#111827" : "#d1d5db"}`, background: on ? "#f9fafb" : "#fff", borderRadius:8, padding:"10px 12px", cursor:"pointer" }}>
          <input type="checkbox" checked={on} onChange={() => alternar(p)} style={{ accentColor:"#111827" }}/>{p}</label>; })}
    </div>
    <div style={{ fontSize:11.5, color:"#9ca3af" }}>Puedes elegir varios. El asesor consultará las bases de QA y producción de esos países y te dirá en qué difieren.</div>
    <div>
      <div style={{ fontSize:12.5, fontWeight:600, color:"#111827", marginBottom:6 }}><span style={{ color:"#9ca3af", marginRight:6 }}>2.</span>Describe el cambio <span style={{ fontWeight:400, color:"#9ca3af" }}>(opcional)</span></div>
      <textarea value={desc} onChange={e => setDesc(e.target.value)} rows={3} maxLength={4000} placeholder="Ej.: bloquear el cierre de una expedición parcial salvo que lo autorice un supervisor…"
        style={{ width:"100%", boxSizing:"border-box", fontSize:13.5, fontFamily:DESIGN.font, padding:"8px 10px", border:"1px solid #d1d5db", borderRadius:7, color:DESIGN.ink, background:"#fff", outline:"none", resize:"vertical", lineHeight:1.5 }}/>
    </div>
    <div>
      <div style={{ fontSize:12.5, fontWeight:600, color:"#111827", marginBottom:6 }}><span style={{ color:"#9ca3af", marginRight:6 }}>3.</span>Adjuntos <span style={{ fontWeight:400, color:"#9ca3af" }}>(opcional)</span></div>
      {adjuntos}
    </div>
    <div style={{ display:"flex", gap:8, justifyContent:"flex-end" }}>
      <button type="button" onClick={onCancelar} style={{ ...btn, color:"#374151", background:"#fff", border:"1px solid #d1d5db" }}>Cancelar</button>
      <button type="submit" disabled={!listo} style={{ ...btn, color:"#fff", background: listo ? "#111827" : "#9ca3af", cursor: listo ? "pointer" : "default" }}>{desc.trim() || hayAdj ? "Analizar" : "Continuar"}</button>
    </div>
  </form>;
}

// Llena la plantilla (public/plantillas/solicitud_cambio.docx: el machote de ePRAC con marcadores) y la descarga
async function descargarSolicitud({ solicitud: s, solicitante, fecha }) {
  const [{ default: PizZip }, { default: Docxtemplater }] = await Promise.all([import("pizzip"), import("docxtemplater")]);
  const r = await fetch(`${import.meta.env.BASE_URL}plantillas/solicitud_cambio.docx`);
  if (!r.ok) throw new Error("no se encontró la plantilla del documento");
  const doc = new Docxtemplater(new PizZip(await r.arrayBuffer()), { paragraphLoop:true, linebreaks:true, nullGetter:() => "" });
  doc.render({ ...s, solicitante, fecha });
  const blob = doc.getZip().generate({ type:"blob", mimeType:"application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `SOLICITUD DE CAMBIO_${String(s.titulo || "cambio").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80)}.docx`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// Resultado de la vista de pruebas: recorrido del documento por las bases, causas, lo que falta y la evidencia
function ResultadoPrueba({ r }) {
  const x = r.respuesta || {}, v = veredictoDe(r);
  const [verHerr, setVerHerr] = useState(false);
  return <div style={{ marginTop:14, background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:10, padding:"16px 18px" }}>
    {r.pregunta && <div style={{ fontSize:12, color:DESIGN.muted, marginBottom:8 }}>«{r.pregunta}»</div>}
    <div style={{ display:"flex", gap:10, alignItems:"center", flexWrap:"wrap" }}>
      <span style={{ display:"inline-flex", alignItems:"center", gap:7, fontSize:13.5, fontWeight:600, color:"#111827", border:"1px solid #e5e7eb", borderRadius:7, padding:"5px 12px" }}><span style={{ width:8, height:8, borderRadius:"50%", background:v.color }}/>{v.label}</span>
      {x.reformulacion && <span style={{ fontSize:13.5, color:DESIGN.inkSoft }}>{x.reformulacion}</span>}
      {x.responsable && <span style={{ fontSize:12.5, color:DESIGN.inkSoft, marginLeft:"auto" }}>Lo resuelve: <b style={{ color:DESIGN.ink }}>{RESPONSABLE[x.responsable] || x.responsable}</b></span>}
    </div>
    {x.resumen && <p style={{ fontSize:14.5, color:DESIGN.ink, lineHeight:1.6, margin:"12px 0 0", fontWeight:500 }}>{x.resumen}</p>}
    {x.recorrido?.length > 0 && <Caja titulo="Recorrido del documento">
      <div style={{ display:"grid", gap:0, borderLeft:`2px solid ${DESIGN.border}`, marginLeft:8 }}>{x.recorrido.map((e, i) => { const k = ESTADO_ETAPA[e.estado] || ESTADO_ETAPA.no_verificado;
        return <div key={i} style={{ position:"relative", padding:"6px 0 8px 18px" }}>
          <span style={{ position:"absolute", left:-10, top:6, width:18, height:18, borderRadius:999, background:"#fff", border:`2px solid ${k.color}`, color:k.color, fontSize:11, fontWeight:800, display:"grid", placeItems:"center" }}>{k.icono}</span>
          <div style={{ fontSize:13.5, fontWeight:700, color:DESIGN.ink }}>{e.etapa} <span style={{ fontSize:11.5, fontWeight:700, color:k.color }}>· {k.label}</span></div>
          <div style={{ fontSize:11.5, color:DESIGN.muted, fontFamily:"ui-monospace, monospace" }}>{e.sistema}</div>
          <div style={{ fontSize:13, color:DESIGN.inkSoft, lineHeight:1.5 }}>{e.detalle}</div>
        </div>; })}</div></Caja>}
    {x.causas_probables?.length > 0 && <Caja titulo="Causas probables">
      <table style={{ width:"100%", borderCollapse:"collapse", border:`1px solid ${DESIGN.border}` }}>
        <thead><tr>{["Causa", "Probabilidad", "Evidencia", "Cómo confirmarlo"].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
        <tbody>{x.causas_probables.map((c, k) => <tr key={k}><td style={{ ...td, fontWeight:600 }}>{c.causa}</td>
          <td style={td}><span style={{ fontSize:11, fontWeight:700, color:SEV[c.probabilidad] === "#15803d" ? "#64748b" : SEV[c.probabilidad] || DESIGN.muted, textTransform:"uppercase" }}>{c.probabilidad}</span></td>
          <td style={td}>{c.evidencia}</td><td style={td}>{c.como_confirmar}</td></tr>)}</tbody>
      </table></Caja>}
    {x.informacion_necesaria?.length > 0 && <Caja titulo="Para seguir, hace falta">
      <ul style={{ margin:0, paddingLeft:18, display:"grid", gap:3 }}>{x.informacion_necesaria.map((p, k) => <li key={k} style={{ fontSize:13, color:"#92400e" }}>{p}</li>)}</ul></Caja>}
    {x.recomendacion && <div style={{ marginTop:12, background:v.bg, border:`1px solid ${v.color}33`, borderRadius:9, padding:"10px 14px", fontSize:13.5, color:DESIGN.ink, lineHeight:1.55 }}><b style={{ color:v.color }}>Qué hacer: </b>{x.recomendacion}</div>}
    {x.consultas_bd?.length > 0 && <Caja titulo={`Evidencia en las bases · ${x.consultas_bd.length} consultas`}>
      <table style={{ width:"100%", borderCollapse:"collapse", border:`1px solid ${DESIGN.border}` }}>
        <thead><tr>{["Base", "Qué se consultó", "Resultado"].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
        <tbody>{x.consultas_bd.map((c, k) => <tr key={k}><td style={{ ...td, whiteSpace:"nowrap", fontFamily:"ui-monospace, monospace", fontSize:12 }}>{c.base}</td><td style={td}>{c.que}</td><td style={td}>{c.resultado}</td></tr>)}</tbody>
      </table></Caja>}
    {x.consultas_previas?.length > 0 && <Caja titulo="Se apoyó en consultas anteriores">
      <div style={{ display:"grid", gap:4 }}>{x.consultas_previas.map(c => <div key={c.id} style={{ fontSize:12.5, color:DESIGN.inkSoft }}><b style={{ color:DESIGN.ink }}>Consulta del {c.fecha}</b> — {c.uso}</div>)}</div></Caja>}
    {x.analisis && <Caja titulo="Análisis"><div style={{ background:DESIGN.sunken, borderRadius:9, padding:"8px 14px" }}><Markdown texto={x.analisis}/></div></Caja>}
    {x.fuentes?.length > 0 && <Caja titulo={`Fuentes · ${x.fuentes.length}`}><div style={{ display:"flex", gap:5, flexWrap:"wrap" }}>{x.fuentes.map(f => <span key={f.id} style={{ fontSize:11.5, color:"#475569", background:"#47556912", border:"1px solid #47556940", borderRadius:5, padding:"2px 8px" }}>{f.titulo || f.id}</span>)}</div></Caja>}
    <div style={{ marginTop:14, paddingTop:10, borderTop:`1px solid ${DESIGN.border}`, fontSize:11.5, color:DESIGN.muted, display:"flex", gap:10, flexWrap:"wrap", alignItems:"center" }}>
      <span>{r.modelo} · {r.tokens?.entrada ? `${Math.round(r.tokens.entrada / 1000)}k tokens de entrada, ${((r.tokens.salida || 0) / 1000).toFixed(1)}k de salida` : ""}{r.duracion_ms ? ` · ${Math.round(r.duracion_ms / 1000)} s` : ""}</span>
      {r.herramientas?.length > 0 && <button onClick={() => setVerHerr(v => !v)} style={{ background:"none", border:"none", padding:0, color:"#334155", cursor:"pointer", fontFamily:DESIGN.font, fontSize:11.5 }}>{verHerr ? "▾" : "▸"} {r.herramientas.length} consultas del agente</button>}
    </div>
    {verHerr && <ol style={{ margin:"6px 0 0", paddingLeft:20, fontSize:11.5, color:DESIGN.inkSoft }}>{r.herramientas.map((h, k) => <li key={k}><code>{h.herramienta}</code> {JSON.stringify(h.args)}</li>)}</ol>}
  </div>;
}

function Caja({ titulo, children }) {
  return <div style={{ marginTop:14 }}><div style={{ fontSize:10.5, fontWeight:700, color:DESIGN.muted, letterSpacing:"0.08em", textTransform:"uppercase", marginBottom:6 }}>{titulo}</div>{children}</div>;
}

function Resultado({ r, onVerSolicitud }) {
  const x = r.respuesta || {}, v = VEREDICTO[x.veredicto] || VEREDICTO.falta_informacion, a = x.afecta || {};
  const [verHerr, setVerHerr] = useState(false);
  const chips = (xs, color) => <div style={{ display:"flex", gap:5, flexWrap:"wrap" }}>{xs.map(t => <span key={t} style={{ fontSize:11.5, color, background:color + "12", border:`1px solid ${color}40`, borderRadius:5, padding:"2px 8px" }}>{t}</span>)}</div>;
  return <div style={{ marginTop:14, background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:10, padding:"16px 18px" }}>
    {r.pregunta && <div style={{ fontSize:12, color:DESIGN.muted, marginBottom:8 }}>«{r.pregunta}»</div>}
    <div style={{ display:"flex", gap:10, alignItems:"center", flexWrap:"wrap" }}>
      <span style={{ display:"inline-flex", alignItems:"center", gap:7, fontSize:13.5, fontWeight:600, color:"#111827", border:"1px solid #e5e7eb", borderRadius:7, padding:"5px 12px" }}><span style={{ width:8, height:8, borderRadius:"50%", background:v.color }}/>{v.label}</span>
      {x.reformulacion && <span style={{ fontSize:13.5, color:DESIGN.inkSoft }}>{x.reformulacion}</span>}
    </div>
    {x.resumen && <p style={{ fontSize:14.5, color:DESIGN.ink, lineHeight:1.6, margin:"12px 0 0", fontWeight:500 }}>{x.resumen}</p>}
    {x.recomendacion && <div style={{ marginTop:12, background:v.bg, border:`1px solid ${v.color}33`, borderRadius:9, padding:"10px 14px", fontSize:13.5, color:DESIGN.ink, lineHeight:1.55 }}><b style={{ color:v.color }}>Recomendación: </b>{x.recomendacion}</div>}
    {x.por_ambiente?.length > 0 && <Caja titulo="QA vs. producción">
      <table style={{ width:"100%", borderCollapse:"collapse", border:`1px solid ${DESIGN.border}` }}>
        <thead><tr>{["País", "Ambiente", "Cómo afecta", "Evidencia"].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
        <tbody>{x.por_ambiente.map((e, k) => <tr key={k}><td style={{ ...td, fontWeight:600, whiteSpace:"nowrap" }}>{e.pais}</td>
          <td style={{ ...td, whiteSpace:"nowrap" }}><span title={e.verificado ? "Verificado en la base" : "Sin verificar en la base"} style={{ display:"inline-flex", alignItems:"center", gap:6 }}><span style={{ width:7, height:7, borderRadius:"50%", background: e.verificado ? "#16a34a" : "#9ca3af" }}/>{e.ambiente}</span></td>
          <td style={td}>{e.impacto}</td><td style={{ ...td, fontSize:12, color:DESIGN.inkSoft }}>{e.evidencia}</td></tr>)}</tbody>
      </table></Caja>}
    {x.implicaciones?.length > 0 && <Caja titulo="Implicaciones">
      <table style={{ width:"100%", borderCollapse:"collapse", border:`1px solid ${DESIGN.border}` }}>
        <thead><tr>{["Área", "Detalle", "Severidad"].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
        <tbody>{x.implicaciones.map((i, k) => <tr key={k}><td style={{ ...td, fontWeight:600, whiteSpace:"nowrap" }}>{i.area}</td><td style={td}>{i.detalle}</td>
          <td style={td}><span style={{ fontSize:11, fontWeight:700, color:SEV[i.severidad] || DESIGN.muted, textTransform:"uppercase" }}>{i.severidad}</span></td></tr>)}</tbody>
      </table></Caja>}
    {(a.tablas?.length || a.pantallas?.length || a.procesos?.length || a.clientes?.length) ? <Caja titulo="Qué afecta">
      <table style={{ width:"100%", borderCollapse:"collapse" }}><tbody>
        {[["Tablas", a.tablas, "#475569"], ["Pantallas", a.pantallas, "#475569"], ["Procesos", a.procesos, "#475569"], ["Clientes / compañías", a.clientes, "#475569"]].filter(([, xs]) => xs?.length).map(([k, xs, c]) =>
          <tr key={k}><td style={{ ...td, width:150, color:DESIGN.muted, fontWeight:600 }}>{k}</td><td style={td}>{chips(xs, c)}</td></tr>)}
      </tbody></table></Caja> : null}
    {x.consultas_previas?.length > 0 && <Caja titulo="Se apoyó en consultas anteriores (no repitió ese análisis)">
      <div style={{ display:"grid", gap:4 }}>{x.consultas_previas.map(c => <div key={c.id} style={{ fontSize:12.5, color:DESIGN.inkSoft }}><b style={{ color:DESIGN.ink }}>Consulta del {c.fecha}</b> — {c.uso}</div>)}</div>
    </Caja>}
    {x.solicitudes_relacionadas?.length > 0 && <Caja titulo="Solicitudes de cambio relacionadas (precedentes)">
      <table style={{ width:"100%", borderCollapse:"collapse", border:`1px solid ${DESIGN.border}` }}>
        <thead><tr>{["Solicitud", "Relación"].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
        <tbody>{x.solicitudes_relacionadas.map(s => <tr key={s.id}><td style={{ ...td, whiteSpace:"nowrap" }}><button onClick={() => onVerSolicitud(s.id)} style={{ background:"none", border:"none", padding:0, color:"#334155", fontWeight:700, cursor:"pointer", fontFamily:DESIGN.font, fontSize:12.5, textAlign:"left" }}>{s.titulo} ›</button></td><td style={td}>{s.relacion}</td></tr>)}</tbody>
      </table></Caja>}
    {x.analisis && <Caja titulo="Análisis"><div style={{ background:DESIGN.sunken, borderRadius:9, padding:"8px 14px" }}><Markdown texto={x.analisis}/></div></Caja>}
    {x.preguntas_abiertas?.length > 0 && <Caja titulo="Preguntas abiertas"><ul style={{ margin:0, paddingLeft:18, display:"grid", gap:3 }}>{x.preguntas_abiertas.map((p, k) => <li key={k} style={{ fontSize:13, color:DESIGN.inkSoft }}>{p}</li>)}</ul></Caja>}
    {x.fuentes?.length > 0 && <Caja titulo={`Fuentes · ${x.fuentes.length}`}>{chips(x.fuentes.map(f => f.titulo || f.id), "#475569")}</Caja>}
    <div style={{ marginTop:14, paddingTop:10, borderTop:`1px solid ${DESIGN.border}`, fontSize:11.5, color:DESIGN.muted, display:"flex", gap:10, flexWrap:"wrap", alignItems:"center" }}>
      <span>{r.modelo} · {r.tokens?.entrada ? `${Math.round(r.tokens.entrada / 1000)}k tokens de entrada, ${((r.tokens.salida || 0) / 1000).toFixed(1)}k de salida` : ""}{r.duracion_ms ? ` · ${Math.round(r.duracion_ms / 1000)} s` : ""}</span>
      {r.herramientas?.length > 0 && <button onClick={() => setVerHerr(v => !v)} style={{ background:"none", border:"none", padding:0, color:"#334155", cursor:"pointer", fontFamily:DESIGN.font, fontSize:11.5 }}>{verHerr ? "▾" : "▸"} {r.herramientas.length} consultas del agente</button>}
    </div>
    {verHerr && <ol style={{ margin:"6px 0 0", paddingLeft:20, fontSize:11.5, color:DESIGN.inkSoft }}>{r.herramientas.map((h, k) => <li key={k}><code>{h.herramienta}</code> {JSON.stringify(h.args)}</li>)}</ol>}
  </div>;
}

// ── Documentación oficial ePRAC: cargador + Solicitudes de cambio | Documentación de desarrollos ──
function DocumentacionEprac({ verSol, setVerSol }) {
  const { puede } = useAuth();
  const [sec, setSec] = useState("solicitudes");
  const [n, setN] = useState({});
  useEffect(() => {
    let vivo = true;
    Promise.all([supabase.from("solicitudes_cambio").select("id", { count:"exact", head:true }),
      supabase.from("asesor_docs").select("id", { count:"exact", head:true }).eq("tipo", "desarrollo"),
      supabase.from("asesor_docs").select("id", { count:"exact", head:true }).eq("tipo", "planilla").eq("meta->>categoria", "libro")])
      .then(([a, b, c]) => { if (vivo) setN({ solicitudes:a.count, desarrollos:b.count, excel:c.count }); });
    return () => { vivo = false; };
  }, []);
  const verSolicitud = (id) => { setVerSol(id); setSec("solicitudes"); };
  return <div>
    {puede("eprac.cargar") && <EpracCargador onVerSolicitud={verSolicitud} onVerDesarrollos={() => setSec("desarrollos")} onVerExcel={() => setSec("excel")}/>}
    <div style={{ display:"flex", gap:6, margin:"4px 0 12px" }}>
      {[["solicitudes", "Solicitudes de cambio", n.solicitudes], ["desarrollos", "Documentación de desarrollos", n.desarrollos], ["excel", "Interfaces y Excel", n.excel]].map(([id, l, c]) => {
        const on = sec === id;
        return <button key={id} onClick={() => setSec(id)} style={{ padding:"7px 16px", borderRadius:8, border:`1px solid ${on ? DESIGN.ink : DESIGN.border}`, background:on ? DESIGN.ink : "#fff", color:on ? "#fff" : DESIGN.inkSoft, fontWeight:on ? 700 : 500, fontSize:14, cursor:"pointer", fontFamily:DESIGN.font }}>
          {l}{c != null && <span style={{ opacity:0.7, marginLeft:6 }}>{c}</span>}</button>;
      })}
    </div>
    {sec === "solicitudes" ? <Solicitudes key={verSol || "todas"} abrir={verSol}/> : sec === "excel" ? <InterfacesExcel/> : <Desarrollos onVerSolicitud={verSolicitud}/>}
  </div>;
}

// ── Interfaces y Excel: los Excel cargados, hoja por hoja. Las especificaciones de
// interfaces (interfaces_spec) se muestran con su estructura real en PROD y QA y
// con los riesgos que anticipan; las hojas de datos, con su perfil de columnas.
const SEV_ENVIO = { alta:{ label:"Falla el envío", color:"#b91c1c", bg:"#f9fafb" }, media:{ label:"Riesgo", color:"#b45309", bg:"#f9fafb" }, baja:{ label:"Aviso", color:"#475569", bg:"#f9fafb" } };
function InterfacesExcel() {
  const [libros, setLibros] = useState(null);
  const [specs, setSpecs] = useState([]);
  const [abierta, setAbierta] = useState(null);     // id de interfaces_spec o de la hoja de datos
  const [detalle, setDetalle] = useState({});        // id → fila completa / texto
  const [q, setQ] = useState("");
  const [verOcultas, setVerOcultas] = useState(false);
  useEffect(() => {
    let vivo = true;
    Promise.all([supabase.from("asesor_docs").select("id,titulo,meta").eq("tipo", "planilla").eq("meta->>categoria", "libro"),
      supabase.from("interfaces_spec").select("id,cliente,interfaz,tabla_bd,hoja,oculta,documento,direccion,descripcion,hallazgos,snapshot")])
      .then(([a, b]) => { if (!vivo) return; setLibros((a.data || []).sort((x, y) => String(y.meta?.fecha || "").localeCompare(String(x.meta?.fecha || "")))); setSpecs(b.data || []); });
    return () => { vivo = false; };
  }, []);
  if (libros === null) return <div style={{ color:DESIGN.muted, fontSize:13 }}>Cargando…</div>;
  if (!libros.length) return <div style={{ fontSize:13.5, color:DESIGN.muted, padding:"10px 0" }}>Todavía no hay Excel cargados. Cárgalos arriba (.xlsx): se leen todas las hojas y, si son la guía de interfaces de ePRAC, cada interfaz se cruza con la estructura real de QA y producción.</div>;
  const abrir = async (id, esSpec) => {
    if (abierta === id) { setAbierta(null); return; }
    setAbierta(id);
    if (detalle[id]) return;
    const { data } = esSpec ? await supabase.from("interfaces_spec").select("campos,ambientes,notas,origen").eq("id", id).maybeSingle()
      : await supabase.from("asesor_docs").select("texto,meta").eq("id", id).maybeSingle();
    setDetalle(d => ({ ...d, [id]: data || {} }));
  };
  const descargar = async (m) => {
    const { data } = await supabase.storage.from("eprac-docs").createSignedUrl(m.carga_path, 300, { download: m.archivo?.split("/").pop() || true });
    if (data?.signedUrl) window.open(data.signedUrl, "_blank", "noopener");
  };
  const nq = q.trim().toLowerCase();
  const cuenta = hs => ["alta", "media", "baja"].map(k => [k, (hs || []).filter(h => h.severidad === k).length]).filter(([, n]) => n);
  const chip = (txt, c) => <span style={{ fontSize:11.5, fontWeight:700, color:c, background:c + "14", border:`1px solid ${c}33`, borderRadius:5, padding:"1px 7px", whiteSpace:"nowrap" }}>{txt}</span>;
  return <div>
    <div style={{ display:"flex", gap:10, alignItems:"center", flexWrap:"wrap", marginBottom:10 }}>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar interfaz, hoja o campo…" style={{ fontSize:13, padding:"7px 10px", border:`1px solid ${DESIGN.borderStrong}`, borderRadius:7, fontFamily:DESIGN.font, width:280 }}/>
      <label style={{ fontSize:12.5, color:DESIGN.inkSoft, display:"flex", gap:5, alignItems:"center", cursor:"pointer" }}><input type="checkbox" checked={verOcultas} onChange={e => setVerOcultas(e.target.checked)}/> Ver hojas ocultas del Excel</label>
      <span style={{ fontSize:12.5, color:DESIGN.muted, flex:"1 1 320px" }}>Pregúntale al asesor «¿qué pasa si mando esta OC a QA / a producción?» y adjunta o pega los datos: valida cada campo contra estas especificaciones y contra la estructura real de cada ambiente.</span>
    </div>
    {libros.map(l => { const m = l.meta || {}, hojas = (m.hojas || []).filter(h => verOcultas || !h.oculta);
      const visibles = hojas.filter(h => !nq || JSON.stringify(h).toLowerCase().includes(nq));
      return <div key={l.id} style={{ background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:10, padding:"12px 14px", marginBottom:12 }}>
        <div style={{ display:"flex", gap:8, alignItems:"baseline", flexWrap:"wrap" }}>
          <span style={{ fontSize:15.5, fontWeight:700, color:DESIGN.ink }}>📊 {l.titulo}</span>
          {m.cliente && chip(m.cliente, "#111827")}
          {chip(m.clase === "interfaces" ? "Guía de interfaces" : "Datos", m.clase === "interfaces" ? "#334155" : "#475569")}
          <span style={{ fontSize:12, color:DESIGN.muted }}>{(m.hojas || []).length} hojas · {m.fuente}{m.fecha ? ` · ${new Date(m.fecha).toLocaleDateString("es-CR")}` : ""}</span>
          {m.carga_path && <button onClick={() => descargar(m)} style={{ ...btn, background:DESIGN.sunken2, color:DESIGN.inkSoft, padding:"3px 9px", marginLeft:"auto" }}>Descargar</button>}
        </div>
        {m.alertas > 0 && <div style={{ fontSize:13, color:"#991b1b", background:"#fef2f2", border:"1px solid #fecaca", borderRadius:8, padding:"7px 10px", marginTop:8, lineHeight:1.5 }}>
          <b>{m.alertas} riesgos harían fallar un envío</b> según la estructura real de las bases (tamaños, tipos, columnas que no existen u obligatorios no documentados). Ábrelos por interfaz.</div>}
        <table style={{ width:"100%", borderCollapse:"collapse", marginTop:8 }}>
          <thead><tr>{["Hoja", "Contenido", "Tabla real", "Riesgos al enviar", ""].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
          <tbody>{visibles.map(h => { const sp = specs.find(x => x.id === h.id), id = h.id, ab = abierta === id, d = detalle[id];
            return <Fragment key={id}>
              <tr onClick={() => abrir(id, h.tipo === "interfaz")} style={{ cursor:"pointer", background: ab ? DESIGN.sunken : "transparent" }}>
                <td style={{ fontSize:13, fontWeight:600, color:DESIGN.ink, padding:"7px 10px", borderBottom:`1px solid ${DESIGN.sunken2}` }}>{h.hoja}{h.oculta && <span style={{ fontWeight:500, color:DESIGN.mutedSoft }}> · oculta</span>}</td>
                <td style={{ fontSize:12.5, color:DESIGN.inkSoft, padding:"7px 10px", borderBottom:`1px solid ${DESIGN.sunken2}` }}>{h.tipo === "interfaz" ? <><b>{h.interfaz}</b> · {h.direccion || "—"} · {h.campos} campos</> : `Datos · ${h.filas} filas · ${h.columnas} columnas`}</td>
                <td style={{ fontSize:12.5, color:DESIGN.inkSoft, padding:"7px 10px", borderBottom:`1px solid ${DESIGN.sunken2}`, fontFamily:"ui-monospace, monospace" }}>{h.tipo === "interfaz" ? (h.tabla_bd || <span style={{ color:"#b91c1c", fontFamily:DESIGN.font }}>no existe</span>) : "—"}</td>
                <td style={{ padding:"7px 10px", borderBottom:`1px solid ${DESIGN.sunken2}` }}><div style={{ display:"flex", gap:4, flexWrap:"wrap" }}>{sp ? cuenta(sp.hallazgos).map(([k, n]) => <Fragment key={k}>{chip(`${n} ${SEV_ENVIO[k].label.toLowerCase()}`, SEV_ENVIO[k].color)}</Fragment>) : null}{sp && !sp.hallazgos?.length && chip("Sin diferencias", "#15803d")}</div></td>
                <td style={{ fontSize:13, color:DESIGN.muted, padding:"7px 10px", borderBottom:`1px solid ${DESIGN.sunken2}` }}>{ab ? "▾" : "▸"}</td>
              </tr>
              {ab && <tr><td colSpan={5} style={{ padding:"10px 12px", background:DESIGN.sunken, borderBottom:`1px solid ${DESIGN.border}` }}>
                {!d ? <span style={{ fontSize:13, color:DESIGN.muted }}>Cargando…</span> : h.tipo === "interfaz" ? <DetalleInterfaz sp={sp} d={d}/>
                  : <pre style={{ whiteSpace:"pre-wrap", fontSize:12.5, lineHeight:1.5, color:DESIGN.inkSoft, margin:0, maxHeight:420, overflowY:"auto", fontFamily:DESIGN.font }}>{d.texto}</pre>}
              </td></tr>}
            </Fragment>; })}</tbody>
        </table>
      </div>; })}
  </div>;
}
function DetalleInterfaz({ sp, d }) {
  const bases = ["PROD", "QA"].flatMap(a => (d.ambientes?.[a] || []).map(b => ({ a, ...b })));
  const col = (b, k) => b.columnas ? Object.entries(b.columnas).find(([c]) => c.toUpperCase() === k)?.[1] : null;
  const riesgoDe = k => (sp?.hallazgos || []).filter(h => h.campo === k);
  const td = { fontSize:12, color:DESIGN.inkSoft, padding:"5px 7px", borderBottom:`1px solid ${DESIGN.border}`, verticalAlign:"top" };
  return <div>
    {sp?.descripcion && <p style={{ fontSize:13, color:DESIGN.inkSoft, margin:"0 0 8px", lineHeight:1.5 }}>{sp.descripcion}{d.origen ? <> · <b>Origen:</b> {d.origen}</> : null}</p>}
    {sp?.hallazgos?.length > 0 && <div style={{ display:"grid", gap:5, marginBottom:10 }}>{sp.hallazgos.map((h, i) => <div key={i} style={{ fontSize:12.5, lineHeight:1.45, color:SEV_ENVIO[h.severidad].color, background:SEV_ENVIO[h.severidad].bg, borderRadius:6, padding:"5px 9px" }}>
      <b>{SEV_ENVIO[h.severidad].label} · {h.ambiente}</b> — {h.detalle}</div>)}</div>}
    <div style={{ overflowX:"auto" }}><table style={{ width:"100%", borderCollapse:"collapse", background:"#fff" }}>
      <thead><tr>{["Campo", "Cond.", "Especificación", "Valores / se envía", ...bases.map(b => `${b.a} · ${b.base}`), "Descripción"].map(h => <th key={h} style={{ ...th, fontSize:10 }}>{h}</th>)}</tr></thead>
      <tbody>{(d.campos || []).map(c => { const r = riesgoDe(c.campo);
        return <tr key={c.campo + (c.json || "")} style={{ background: r.some(x => x.severidad === "alta") ? "#fef2f2" : "transparent" }}>
          <td style={{ ...td, fontWeight:700, color:DESIGN.ink, fontFamily:"ui-monospace, monospace" }}>{c.campo}{c.json && <div style={{ fontWeight:400, color:DESIGN.mutedSoft }}>{c.json}</div>}</td>
          <td style={td}>{c.condicion || ""}</td>
          <td style={{ ...td, fontFamily:"ui-monospace, monospace", whiteSpace:"nowrap" }}>{c.tipo}{c.tamano ? `(${c.tamano})` : ""}{c.sap && <div style={{ fontFamily:DESIGN.font, color:DESIGN.mutedSoft }}>SAP {[c.sap.campo, c.sap.longitud].filter(Boolean).join(" · ")}</div>}</td>
          <td style={td}>{c.valores}{c.valor_interfaz && <div style={{ color:DESIGN.mutedSoft }}>{c.valor_interfaz}</div>}</td>
          {bases.map(b => { const x = col(b, c.campo);
            return <td key={b.a + b.base} style={{ ...td, fontFamily:"ui-monospace, monospace", whiteSpace:"nowrap", color: !b.tabla ? DESIGN.mutedSoft : x ? DESIGN.inkSoft : "#b91c1c" }}>{!b.tabla ? "—" : x ? `${x.t}${x.n === false ? " NN" : ""}` : "no existe"}</td>; })}
          <td style={{ ...td, minWidth:220 }}>{c.descripcion}{c.ampliada && <div style={{ color:DESIGN.mutedSoft }}>{c.ampliada}</div>}</td>
        </tr>; })}</tbody>
    </table></div>
    {d.notas?.length > 0 && <div style={{ fontSize:12.5, color:DESIGN.muted, marginTop:8 }}><b>Notas de la hoja:</b> {d.notas.join(" · ")}</div>}
    <div style={{ fontSize:11.5, color:DESIGN.mutedSoft, marginTop:6 }}>NN = obligatorio en la base (NOT NULL). Estructura de las bases según la instantánea {sp?.snapshot ? `del ${new Date(sp.snapshot).toLocaleString("es-CR")}` : "más reciente"} de schema_watch.</div>
  </div>;
}

// Documentación de desarrollos de ePRAC: especificaciones, flujos y diseños (y aparte, plantillas y estándares)
function Desarrollos({ onVerSolicitud }) {
  const [docs, setDocs] = useState(null);
  const [abierto, setAbierto] = useState({});   // id → texto completo
  const [q, setQ] = useState("");
  useEffect(() => {
    let vivo = true;
    supabase.from("asesor_docs").select("id,tipo,titulo,meta").in("tipo", ["desarrollo", "estandar"]).like("id", "%:%")
      .then(({ data }) => { if (vivo) setDocs((data || []).filter(d => d.id.startsWith("desarrollo:") || d.id.startsWith("estandar:"))
        .sort((a, b) => String(b.meta?.fecha || "").localeCompare(String(a.meta?.fecha || "")))); });
    return () => { vivo = false; };
  }, []);
  if (docs === null) return <div style={{ color:DESIGN.muted, fontSize:13 }}>Cargando…</div>;
  const nq = q.trim().toLowerCase();
  const pasa = d => !nq || JSON.stringify([d.titulo, d.meta?.ficha, d.meta?.extracto, d.meta?.entidades]).toLowerCase().includes(nq);
  const desarrollos = docs.filter(d => d.tipo === "desarrollo" && pasa(d)), plantillas = docs.filter(d => d.tipo === "estandar" && pasa(d));
  const verTexto = async (d) => {
    if (abierto[d.id]) { setAbierto(a => ({ ...a, [d.id]: null })); return; }
    const { data } = await supabase.from("asesor_docs").select("texto").eq("id", d.id).maybeSingle();
    setAbierto(a => ({ ...a, [d.id]: data?.texto || "" }));
  };
  const descargar = async (d) => {
    const { data } = await supabase.storage.from("eprac-docs").createSignedUrl(d.meta.carga_path, 300, { download: d.meta.archivo?.split("/").pop() || true });
    if (data?.signedUrl) window.open(data.signedUrl, "_blank", "noopener");
  };
  const chip = (txt, c = DESIGN.inkSoft) => <span style={{ fontSize:11.5, fontWeight:600, color:c, background:c + "14", border:`1px solid ${c}33`, borderRadius:5, padding:"1px 7px" }}>{txt}</span>;
  const tarjeta = (d) => { const m = d.meta || {}, e = m.entidades || {};
    const menciona = [...(e.procesos || []), ...(e.pantallas || []), ...(e.tablas || [])];
    return <div key={d.id} style={{ background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:10, padding:"12px 14px" }}>
      <div style={{ display:"flex", gap:8, alignItems:"baseline", flexWrap:"wrap" }}>
        <span style={{ fontSize:15, fontWeight:700, color:DESIGN.ink }}>{d.titulo}</span>
        {m.ficha?.ID && chip(m.ficha.ID, "#111827")}{m.ficha?.Estado && chip(m.ficha.Estado, "#15803d")}
        <span style={{ fontSize:12, color:DESIGN.muted }}>{m.fuente || "Carpeta ePRAC"}{m.fecha ? ` · ${new Date(m.fecha).toLocaleDateString("es-CR")}` : ""}</span>
      </div>
      {m.ficha && <div style={{ display:"flex", gap:14, flexWrap:"wrap", marginTop:6, fontSize:12.5, color:DESIGN.inkSoft }}>
        {Object.entries(m.ficha).filter(([k]) => !["ID", "Estado"].includes(k)).map(([k, v]) => <span key={k}><b style={{ color:DESIGN.muted, fontWeight:600 }}>{k}:</b> {v}</span>)}</div>}
      {m.extracto && <p style={{ fontSize:13.5, color:DESIGN.inkSoft, lineHeight:1.55, margin:"8px 0 0" }}>{m.extracto}{m.extracto.length >= 400 ? "…" : ""}</p>}
      {menciona.length > 0 && <div style={{ display:"flex", gap:5, flexWrap:"wrap", marginTop:8 }}>
        <span style={{ fontSize:11.5, fontWeight:700, color:DESIGN.muted, textTransform:"uppercase", letterSpacing:"0.05em" }}>Menciona</span>{menciona.slice(0, 8).map(x => <Fragment key={x}>{chip(x)}</Fragment>)}</div>}
      {m.solicitudes?.length > 0 && <div style={{ display:"flex", gap:8, flexWrap:"wrap", marginTop:8, alignItems:"baseline" }}>
        <span style={{ fontSize:11.5, fontWeight:700, color:DESIGN.muted, textTransform:"uppercase", letterSpacing:"0.05em" }}>Solicitudes relacionadas</span>
        {m.solicitudes.map(s => <button key={s.id} onClick={() => onVerSolicitud(s.id)} style={{ fontSize:12.5, fontWeight:700, color:"#334155", background:"none", border:"none", padding:0, cursor:"pointer", fontFamily:DESIGN.font }}>{s.titulo} ›</button>)}</div>}
      <div style={{ display:"flex", gap:6, marginTop:10 }}>
        <button onClick={() => verTexto(d)} style={{ ...btn, background:DESIGN.sunken2, color:DESIGN.inkSoft, padding:"5px 10px" }}>{abierto[d.id] != null ? "Ocultar texto" : "Ver texto completo"}</button>
        {m.carga_path && <button onClick={() => descargar(d)} style={{ ...btn, background:DESIGN.sunken2, color:DESIGN.inkSoft, padding:"5px 10px" }}>Descargar</button>}
        <span style={{ fontSize:12, color:DESIGN.mutedSoft, alignSelf:"center" }}>{m.archivo}</span>
      </div>
      {abierto[d.id] != null && <pre style={{ whiteSpace:"pre-wrap", fontSize:12.5, lineHeight:1.5, color:DESIGN.inkSoft, background:DESIGN.sunken, border:`1px solid ${DESIGN.border}`, borderRadius:8, padding:"10px 12px", marginTop:8, maxHeight:420, overflowY:"auto", fontFamily:DESIGN.font }}>{abierto[d.id]}</pre>}
    </div>; };
  return <div>
    <div style={{ display:"flex", gap:8, alignItems:"center", flexWrap:"wrap", marginBottom:10 }}>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar en la documentación de desarrollos…" style={{ fontSize:13, padding:"7px 10px", border:`1px solid ${DESIGN.borderStrong}`, borderRadius:7, fontFamily:DESIGN.font, width:300 }}/>
      <span style={{ fontSize:12.5, color:DESIGN.muted }}>Especificaciones técnicas, flujos y documentos de diseño de los desarrollos de ePRAC. El asesor los usa como evidencia al responder.</span>
    </div>
    {desarrollos.length ? <div style={{ display:"grid", gap:10 }}>{desarrollos.map(tarjeta)}</div>
      : <div style={{ fontSize:13.5, color:DESIGN.muted, padding:"10px 0" }}>{nq ? "Ningún documento coincide con la búsqueda." : "Todavía no hay documentación de desarrollos. Cárgala arriba (.docx o .pdf)."}</div>}
    {plantillas.length > 0 && <details style={{ marginTop:16, background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:10, padding:"8px 12px" }}>
      <summary style={{ fontSize:14, fontWeight:700, color:DESIGN.ink, cursor:"pointer" }}>Plantillas y estándares · {plantillas.length} <span style={{ fontSize:12.5, fontWeight:500, color:DESIGN.muted }}>(formatos en blanco y guías para documentar un desarrollo)</span></summary>
      <div style={{ display:"grid", gap:8, marginTop:8 }}>{plantillas.map(tarjeta)}</div>
    </details>}
  </div>;
}

// ── Solicitudes de cambio ────────────────────────────────────────────────────
function Solicitudes({ abrir }) {
  const { puede } = useAuth();
  const editable = puede("eprac.editar");
  const [filas, setFilas] = useState(null);
  const [abierta, setAbierta] = useState(abrir);
  const [q, setQ] = useState("");
  const [fEstado, setFEstado] = useState("");
  const [soloVigentes, setSoloVigentes] = useState(true);   // oculta duplicados y versiones anteriores
  const [fVerif, setFVerif] = useState("");                 // "" | "si" | "no"
  const cargar = useCallback(async () => {
    const { data } = await supabase.from("solicitudes_cambio").select("*").order("fecha", { ascending:false, nullsFirst:false });
    setFilas(data || []);
  }, []);
  useEffect(() => { const t = setTimeout(cargar, 0); return () => clearTimeout(t); }, [cargar]);
  const guardar = async (id, cambios) => {
    setFilas(fs => fs.map(f => f.id === id ? { ...f, ...cambios } : f));
    const { error } = await supabase.from("solicitudes_cambio").update(cambios).eq("id", id);
    if (error) { alert(`No se pudo guardar: ${error.message}`); cargar(); }
  };
  if (filas === null) return <div style={{ color:DESIGN.muted, fontSize:13 }}>Cargando…</div>;
  const n = s => String(s || "").toLowerCase();
  const superada = f => f.relacion && f.relacion.tipo !== "relacionada";
  const vis = filas.filter(f => (!soloVigentes || !superada(f)) && (!fEstado || f.estado === fEstado) && (!fVerif || (fVerif === "si") === !!f.verificado)
    && (!q || [f.titulo, f.modulo, f.descripcion, f.compania, f.numero_eprac, f.proforma].some(x => n(x).includes(n(q)))));
  const nVerif = filas.filter(f => f.verificado && !superada(f)).length, nSinVerif = filas.filter(f => !f.verificado && !superada(f)).length;
  const cuenta = Object.fromEntries(Object.keys(ESTADOS).map(k => [k, filas.filter(f => f.estado === k).length]));
  return <div>
    <div style={{ display:"flex", gap:8, alignItems:"center", flexWrap:"wrap", marginBottom:10 }}>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar solicitud…" style={{ fontSize:13, padding:"7px 10px", border:`1px solid ${DESIGN.borderStrong}`, borderRadius:7, fontFamily:DESIGN.font, width:260 }}/>
      <select value={fEstado} onChange={e => setFEstado(e.target.value)} style={{ fontSize:13, padding:"6px 8px", border:`1px solid ${DESIGN.borderStrong}`, borderRadius:7, fontFamily:DESIGN.font }}>
        <option value="">Todos los estados ({filas.length})</option>{Object.entries(ESTADOS).map(([k, l]) => <option key={k} value={k}>{l} ({cuenta[k]})</option>)}
      </select>
      <select value={fVerif} onChange={e => setFVerif(e.target.value)} style={{ fontSize:13, padding:"6px 8px", border:`1px solid ${DESIGN.borderStrong}`, borderRadius:7, fontFamily:DESIGN.font }}>
        <option value="">Verificadas y sin verificar</option><option value="si">✓ Verificadas en el WMS ({nVerif})</option><option value="no">Sin verificar ({nSinVerif})</option></select>
      <label style={{ fontSize:12.5, color:DESIGN.inkSoft, display:"flex", gap:5, alignItems:"center" }}><input type="checkbox" checked={soloVigentes} onChange={e => setSoloVigentes(e.target.checked)}/>Solo vigentes ({filas.filter(f => !superada(f)).length} de {filas.length}: sin duplicados ni versiones anteriores)</label>
      <span style={{ marginLeft:"auto", fontSize:12, color:DESIGN.muted }}>Marca el estado real de cada una: el asesor lo toma en cuenta al responder.</span>
    </div>
    <div style={{ background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:10, overflowX:"auto" }}>
      <table style={{ width:"100%", borderCollapse:"collapse", minWidth:980 }}>
        <thead><tr>{["Fecha", "Solicitud", "Módulo", "Compañía", "Solicitante", "Prior.", "Estado", "Menciona"].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
        <tbody>{vis.map(f => { const open = abierta === f.id, e = f.entidades || {};
          const menciona = [...(e.tablas || []), ...(e.reglas || [])];
          return <Fragment key={f.id}>
            <tr onClick={() => setAbierta(open ? null : f.id)} style={{ cursor:"pointer", background: open ? "#f8fafc" : "#fff" }}>
              <td style={{ ...td, whiteSpace:"nowrap" }}>{f.fecha ? new Date(f.fecha + "T12:00").toLocaleDateString("es-CR") : "—"}</td>
              <td style={{ ...td, fontWeight:600, minWidth:220 }}>{open ? "▾" : "▸"} {f.titulo}{f.numero_eprac && <span style={{ fontSize:11, color:DESIGN.muted, fontWeight:400 }}> · ePRAC {f.numero_eprac}</span>}
                {f.verificado && <div style={{ marginTop:3, display:"flex", gap:6, alignItems:"baseline", flexWrap:"wrap" }}>
                  <span title={f.verificado_fuente || ""} style={{ fontSize:11, fontWeight:700, color:"#15803d", background:"#15803d14", border:"1px solid #15803d44", borderRadius:4, padding:"0 6px" }}>✓ Verificado en el WMS{f.proforma ? ` · proforma ${f.proforma}` : ""}</span>
                  {f.origen === "lista" ? <span style={{ fontSize:11, fontWeight:500, color:DESIGN.muted }}>solo en la lista de ePRAC (sin documento)</span>
                    : f.verificado_coincidencia === "contenido" && <span title="El nombre en la lista de ePRAC es distinto; se emparejó leyendo la solicitud" style={{ fontSize:11, fontWeight:500, color:DESIGN.muted }}>emparejada por contenido</span>}</div>}
                {f.relacion && <div style={{ fontSize:11, fontWeight:500, color: f.relacion.tipo === "relacionada" ? DESIGN.muted : "#b45309", marginTop:2 }}>{{ duplicado:"Duplicado de", version_anterior:"Versión anterior de", relacionada:"Relacionada con" }[f.relacion.tipo]} «{f.relacion.titulo}»</div>}</td>
              <td style={td}>{f.modulo || "—"}</td><td style={{ ...td, fontSize:12 }}>{f.compania || "—"}</td><td style={{ ...td, fontSize:12 }}>{f.solicitante || "—"}</td>
              <td style={{ ...td, textAlign:"center" }}>{f.prioridad || "—"}</td>
              <td style={td} onClick={e => e.stopPropagation()}>
                <select disabled={!editable} value={f.estado} onChange={e => guardar(f.id, { estado:e.target.value })} style={{ fontSize:12, fontWeight:700, color:COLOR_ESTADO[f.estado], padding:"3px 6px", border:`1px solid ${COLOR_ESTADO[f.estado]}66`, borderRadius:6, background:"#fff", fontFamily:DESIGN.font }}>
                  {Object.entries(ESTADOS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              </td>
              <td style={{ ...td, fontSize:11, color:DESIGN.inkSoft }}>{menciona.slice(0, 3).map(m => <code key={m} style={{ display:"inline-block", marginRight:4 }}>{m}</code>)}{menciona.length > 3 ? `+${menciona.length - 3}` : ""}</td>
            </tr>
            {open && <tr><td colSpan={8} style={{ padding:"4px 14px 16px", background:"#f8fafc", borderBottom:`1px solid ${DESIGN.border}` }}><DetalleSolicitud f={f} editable={editable} onGuardar={c => guardar(f.id, c)}/></td></tr>}
          </Fragment>; })}</tbody>
      </table>
    </div>
  </div>;
}

function DetalleSolicitud({ f, onGuardar, editable }) {
  const [notas, setNotas] = useState(f.notas || "");
  const e = f.entidades || {}, at = f.atencion || {};
  const filas = [["Verificación", f.verificado ? `Verificado en el WMS por ePRAC${f.proforma ? ` · proforma ${f.proforma}` : ""}${f.numero_eprac ? ` · ePRAC ${f.numero_eprac}` : ""} · ${f.verificado_coincidencia === "contenido" ? "emparejada por contenido (el nombre en la lista es distinto)" : f.verificado_coincidencia === "lista" ? "sin documento de solicitud: solo está en la lista" : "mismo nombre en la lista"}. Fuente: ${f.verificado_fuente || "—"}` : null],
    ["Como", f.como], ["Necesito", f.necesito], ["Para", f.para], ["Cliente · almacén · compañía", [f.cliente, f.almacen, f.compania].filter(Boolean).join(" · ")],
    ["Atención de ePRAC", Object.keys(at).length ? [at.fecha && `Fecha ${at.fecha}`, at.atendidoPor && `Atendido por ${at.atendidoPor}`, at.proforma && `Proforma ${at.proforma}`, at.solicitud && `Solicitud ${at.solicitud}`, at.factura && `Factura ${at.factura}`].filter(Boolean).join(" · ") : "Sin datos de atención en el documento"],
    ["Tablas / reglas", [...(e.tablas || []), ...(e.reglas || [])].join(", ")], ["Pantallas", (e.pantallas || []).join(" · ")], ["Procesos del BPA", (e.procesos || []).join(" · ")], ["Archivo", f.archivo]].filter(([, v]) => v);
  const tabla = { width:"100%", borderCollapse:"collapse", background:"#fff", border:`1px solid ${DESIGN.border}` };
  return <div style={{ display:"grid", gridTemplateColumns:"minmax(360px, 1fr) minmax(360px, 1.2fr)", gap:14, marginTop:8 }}>
    <div>
      <table style={tabla}><tbody>{filas.map(([k, v]) => <tr key={k}><td style={{ ...td, width:170, color:DESIGN.muted, fontWeight:600, background:DESIGN.sunken }}>{k}</td><td style={{ ...td, lineHeight:1.5 }}>{v}</td></tr>)}</tbody></table>
      <div style={{ fontSize:10.5, fontWeight:700, color:DESIGN.muted, letterSpacing:"0.08em", margin:"12px 0 5px" }}>NOTAS (las lee el asesor)</div>
      <textarea value={notas} onChange={x => setNotas(x.target.value)} rows={3} placeholder="Qué se aplicó realmente, en qué versión, qué quedó pendiente…" style={{ width:"100%", boxSizing:"border-box", fontSize:12.5, fontFamily:DESIGN.font, padding:"7px 9px", border:`1px solid ${DESIGN.borderStrong}`, borderRadius:7 }}/>
      {editable && notas !== (f.notas || "") && <button onClick={() => onGuardar({ notas })} style={{ ...btn, color:"#fff", background:"#15803d", marginTop:6 }}>Guardar notas</button>}
    </div>
    <div style={{ background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:8, padding:"10px 14px", maxHeight:460, overflowY:"auto" }}>
      {f.situacion_actual && <><div style={{ fontSize:10.5, fontWeight:700, color:DESIGN.muted, letterSpacing:"0.08em", marginBottom:4 }}>SITUACIÓN ACTUAL</div><div style={{ fontSize:12.5, color:DESIGN.ink, lineHeight:1.55, whiteSpace:"pre-wrap", marginBottom:12 }}>{f.situacion_actual}</div></>}
      <div style={{ fontSize:10.5, fontWeight:700, color:DESIGN.muted, letterSpacing:"0.08em", marginBottom:4 }}>CAMBIO SOLICITADO</div>
      <div style={{ fontSize:12.5, color:DESIGN.ink, lineHeight:1.55, whiteSpace:"pre-wrap" }}>{f.descripcion}</div>
    </div>
  </div>;
}

// ── Conocimiento abstracto: correos, chats, imágenes, PDFs y notas ─────────
const CATEGORIA = { incidencia:["Incidencia","#b91c1c"], decision:["Decisión","#111827"], acuerdo:["Acuerdo","#374151"], requerimiento:["Requerimiento","#334155"],
  solicitud_de_cambio:["Solicitud de cambio","#c2410c"], evidencia:["Evidencia","#0891b2"], procedimiento:["Procedimiento","#15803d"], contexto:["Contexto","#475569"] };
const FUENTES = { nota:"Nota", correo:"Correo", chat:"Chat / mensajes", imagen:"Imagen / captura", documento:"Documento" };
const ESTADO_ABS = { pendiente:["Pendiente","#64748b"], procesando:["Procesando…","#334155"], listo:["Listo","#15803d"], error:["Error","#b91c1c"] };
const seguro = n => n.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.-]+/g, "_").slice(-80);

// Texto de un .docx en el navegador (el .docx es un zip; word/document.xml trae el texto)
async function textoDocx(file) {
  const buf = await file.arrayBuffer(), dv = new DataView(buf);
  let eocd = buf.byteLength - 22; while (eocd > 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
  let off = dv.getUint32(eocd + 16, true); const n = dv.getUint16(eocd + 10, true);
  for (let i = 0; i < n; i++) {
    const metodo = dv.getUint16(off + 10, true), comp = dv.getUint32(off + 20, true), ln = dv.getUint16(off + 28, true), le = dv.getUint16(off + 30, true), lc = dv.getUint16(off + 32, true), loc = dv.getUint32(off + 42, true);
    const nombre = new TextDecoder().decode(new Uint8Array(buf, off + 46, ln));
    if (nombre === "word/document.xml") {
      const ini = loc + 30 + dv.getUint16(loc + 26, true) + dv.getUint16(loc + 28, true);
      let datos = new Uint8Array(buf, ini, comp);
      if (metodo === 8) datos = new Uint8Array(await new Response(new Blob([datos]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
      const xml = new TextDecoder().decode(datos);
      return xml.replace(/<\/w:p>/g, "\n").replace(/<w:tab\/>/g, "\t").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/\n{3,}/g, "\n\n").trim();
    }
    off += 46 + ln + le + lc;
  }
  throw new Error("No se encontró el texto del documento Word");
}

function Abstracto() {
  const { puede } = useAuth();
  const puedeCargar = puede("abstracto.cargar"), puedeEliminar = puede("abstracto.eliminar");
  const [filas, setFilas] = useState(null);
  const [texto, setTexto] = useState("");
  const [titulo, setTitulo] = useState("");
  const [fuente, setFuente] = useState("nota");
  const [archivos, setArchivos] = useState([]);       // File[]
  const [enviando, setEnviando] = useState(false);
  const [aviso, setAviso] = useState(null);
  const [abierta, setAbierta] = useState(null);
  const [arrastre, setArrastre] = useState(false);
  const cargar = useCallback(async () => {
    const { data } = await supabase.from("asesor_abstracto").select("*").order("created_at", { ascending:false }).limit(200);
    setFilas(data || []);
  }, []);
  useEffect(() => { const t = setTimeout(cargar, 0); return () => clearTimeout(t); }, [cargar]);
  const procesando = (filas || []).some(f => f.estado === "procesando" || f.estado === "pendiente");
  useEffect(() => { if (!procesando) return; const i = setInterval(cargar, 5000); return () => clearInterval(i); }, [procesando, cargar]);

  // se copia la lista ya: el selector de archivos se vacía justo después (y con él, su FileList)
  const agregar = list => { const nuevos = [...list].filter(f => f.size <= 15 * 1024 * 1024); setArchivos(a => [...a, ...nuevos]); };
  const onPaste = e => { const imgs = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith("image/")); if (imgs.length) { e.preventDefault(); agregar(imgs.map((f, i) => new File([f], `captura-${Date.now()}-${i}.png`, { type:f.type }))); } };

  const procesar = async () => {
    if (!texto.trim() && !archivos.length) return;
    setEnviando(true); setAviso(null);
    try {
      const piezas = [];
      if (texto.trim()) piezas.push({ titulo: titulo.trim() || null, fuente, contenido: texto.trim() });
      for (const f of archivos) {
        const ext = f.name.split(".").pop().toLowerCase();
        if (ext === "docx") piezas.push({ titulo: titulo.trim() || f.name, fuente:"documento", contenido: await textoDocx(f), archivo_nombre: f.name });
        else if (["txt", "eml", "md", "csv", "json", "log"].includes(ext) || f.type.startsWith("text/")) piezas.push({ titulo: titulo.trim() || f.name, fuente: ext === "eml" ? "correo" : "documento", contenido: (await f.text()).slice(0, 200000), archivo_nombre: f.name });
        else if (f.type.startsWith("image/") || f.type === "application/pdf") {
          const path = `${crypto.randomUUID ? crypto.randomUUID() : Date.now()}/${seguro(f.name)}`;
          const { error } = await supabase.storage.from("asesor-abstracto").upload(path, f, { contentType:f.type, upsert:false });
          if (error) throw new Error(`No se pudo subir ${f.name}: ${error.message}`);
          piezas.push({ titulo: titulo.trim() || f.name, fuente: f.type.startsWith("image/") ? "imagen" : "documento", archivo_path:path, archivo_nombre:f.name, mime:f.type });
        } else throw new Error(`Formato no soportado: ${f.name} (usa imagen, PDF, Word, .txt o .eml)`);
      }
      const { data, error } = await supabase.from("asesor_abstracto").insert(piezas).select("id");
      if (error) throw new Error(error.message);
      setTexto(""); setTitulo(""); setArchivos([]); cargar();
      setAviso(`${data.length} pieza${data.length > 1 ? "s" : ""} en proceso: el modelo las clasifica y las suma a la base de conocimiento (≈ 30–90 s cada una).`);
      for (const r of data) { await supabase.functions.invoke("asesor-abstracto", { body:{ id:r.id } }); cargar(); }
    } catch (e) { setAviso(`⚠ ${e.message}`); }
    setEnviando(false);
  };
  const reprocesar = async id => { await supabase.from("asesor_abstracto").update({ estado:"pendiente" }).eq("id", id); cargar(); await supabase.functions.invoke("asesor-abstracto", { body:{ id } }); cargar(); };
  const eliminar = async f => {
    if (!confirm(`¿Eliminar «${f.titulo || f.archivo_nombre || "esta pieza"}» y quitarla de la base de conocimiento del asesor?`)) return;
    if (f.archivo_path) await supabase.storage.from("asesor-abstracto").remove([f.archivo_path]);
    await supabase.from("asesor_docs").delete().eq("id", `abstracto:${f.id}`);
    await supabase.from("asesor_abstracto").delete().eq("id", f.id);
    setAbierta(null); cargar();
  };

  const campo = { fontSize:13, fontFamily:DESIGN.font, padding:"7px 10px", border:`1px solid ${DESIGN.borderStrong}`, borderRadius:8, boxSizing:"border-box" };
  return <div>
    {puedeCargar && <div onDragOver={e => { e.preventDefault(); setArrastre(true); }} onDragLeave={() => setArrastre(false)} onDrop={e => { e.preventDefault(); setArrastre(false); agregar(e.dataTransfer.files); }}
      style={{ background: arrastre ? "#f8fafc" : "#fff", border:`1.5px ${arrastre ? "dashed #111827" : `solid ${DESIGN.border}`}`, borderRadius:12, padding:"14px 16px", marginBottom:14 }}>
      <div style={{ fontSize:13, color:DESIGN.inkSoft, marginBottom:8, lineHeight:1.5 }}>Pega aquí correos, conversaciones de WhatsApp, notas de reuniones o arrastra capturas, fotos, PDFs y documentos Word. El modelo los <b>clasifica</b>, los <b>resume</b> (hechos, decisiones, pendientes), los <b>interpreta</b> para el WMS y el BPA y los <b>enlaza</b> con tablas, pantallas, procesos y solicitudes reales; luego el asesor los usa como evidencia. Se ocultan correos y teléfonos.</div>
      <div style={{ display:"flex", gap:8, marginBottom:8, flexWrap:"wrap" }}>
        <input value={titulo} onChange={e => setTitulo(e.target.value)} placeholder="Título (opcional)" style={{ ...campo, flex:"1 1 260px" }}/>
        <select value={fuente} onChange={e => setFuente(e.target.value)} style={campo}>{Object.entries(FUENTES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </div>
      <textarea value={texto} onChange={e => setTexto(e.target.value)} onPaste={onPaste} rows={6} placeholder="Pega el texto del correo o del chat… (también puedes pegar una captura con Ctrl+V)"
        style={{ ...campo, width:"100%", resize:"vertical", lineHeight:1.5 }}/>
      <div style={{ display:"flex", gap:8, alignItems:"center", flexWrap:"wrap", marginTop:8 }}>
        <label style={{ ...btn, color:DESIGN.ink, background:DESIGN.sunken2, display:"inline-block" }}>📎 Adjuntar archivos
          <input type="file" multiple accept="image/*,.pdf,.docx,.txt,.eml,.md,.csv" onChange={e => { agregar(e.target.files); e.target.value = ""; }} style={{ display:"none" }}/></label>
        {archivos.map((f, i) => <span key={i} style={{ fontSize:12, color:DESIGN.inkSoft, background:"#f1f5f9", border:`1px solid ${DESIGN.border}`, borderRadius:999, padding:"3px 10px" }}>
          {f.type.startsWith("image/") ? "🖼" : "📄"} {f.name} <button onClick={() => setArchivos(a => a.filter((_, k) => k !== i))} style={{ background:"none", border:"none", cursor:"pointer", color:DESIGN.muted }}>✕</button></span>)}
        <button onClick={procesar} disabled={enviando || (!texto.trim() && !archivos.length)} style={{ ...btn, marginLeft:"auto", color:"#fff", background: enviando || (!texto.trim() && !archivos.length) ? "#cbd5e1" : "#111827" }}>{enviando ? "Procesando…" : "Cargar y procesar"}</button>
      </div>
      {aviso && <div style={{ fontSize:12.5, color: aviso.startsWith("⚠") ? "#991b1b" : "#1f2937", marginTop:8 }}>{aviso}</div>}
    </div>}

    {filas === null ? <div style={{ color:DESIGN.muted, fontSize:13 }}>Cargando…</div> :
    <div style={{ background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:10, overflowX:"auto" }}>
      <table style={{ width:"100%", borderCollapse:"collapse", minWidth:900 }}>
        <thead><tr>{["Cargado", "Título", "Fuente", "Categoría", "Estado", "Relacionado con"].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
        <tbody>
          {!filas.length && <tr><td colSpan={6} style={{ ...td, color:DESIGN.muted, textAlign:"center", padding:20 }}>Todavía no hay conocimiento abstracto cargado.</td></tr>}
          {filas.map(f => { const r = f.resultado || {}, c = CATEGORIA[f.categoria], es = ESTADO_ABS[f.estado], open = abierta === f.id;
            const rel = r.entidades ? [...r.entidades.procesos, ...r.entidades.solicitudes, ...r.entidades.tablas, ...r.entidades.pantallas].slice(0, 4) : [];
            return <Fragment key={f.id}>
              <tr onClick={() => setAbierta(open ? null : f.id)} style={{ cursor:"pointer", background: open ? "#f8fafc" : "#fff" }}>
                <td style={{ ...td, whiteSpace:"nowrap" }}>{fecha(f.created_at)}</td>
                <td style={{ ...td, fontWeight:600, minWidth:220 }}>{open ? "▾" : "▸"} {f.titulo || r.titulo || f.archivo_nombre || "Sin título"}<Origen f={f}/>{f.titulo && r.titulo && r.titulo !== f.titulo && <div style={{ fontSize:11.5, fontWeight:400, color:DESIGN.muted }}>{r.titulo}</div>}</td>
                <td style={td}>{FUENTES[r.fuente || f.fuente]}</td>
                <td style={td}>{c ? <span style={{ fontSize:11.5, fontWeight:700, color:c[1], background:c[1] + "14", border:`1px solid ${c[1]}44`, borderRadius:5, padding:"1px 8px" }}>{c[0]}</span> : "—"}</td>
                <td style={td}><span style={{ fontSize:11.5, fontWeight:700, color:es[1] }}>{es[0]}</span>{f.estado === "error" && <div style={{ fontSize:11, color:"#991b1b" }}>{f.error?.slice(0, 80)}</div>}</td>
                <td style={{ ...td, fontSize:11.5, color:DESIGN.inkSoft }}>{rel.join(" · ")}</td>
              </tr>
              {open && <tr><td colSpan={6} style={{ padding:"4px 14px 16px", background:"#f8fafc", borderBottom:`1px solid ${DESIGN.border}` }}><DetalleAbstracto f={f} onReprocesar={() => reprocesar(f.id)} onEliminar={puedeEliminar ? () => eliminar(f) : null} onReprocesarOk={puedeCargar}/></td></tr>}
            </Fragment>; })}
        </tbody>
      </table>
    </div>}
  </div>;
}

function DetalleAbstracto({ f, onReprocesar, onEliminar, onReprocesarOk }) {
  const r = f.resultado || {}, e = r.entidades || {};
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!f.archivo_path) return;
    supabase.storage.from("asesor-abstracto").createSignedUrl(f.archivo_path, 600).then(({ data }) => setUrl(data?.signedUrl || null));
  }, [f.archivo_path]);
  const [verOriginal, setVerOriginal] = useState(false);
  const filas = [["Resumen", r.resumen], ["Interpretación para el WMS / BPA", r.interpretacion],
    ["Hechos", r.hechos?.length ? <ul style={{ margin:0, paddingLeft:18 }}>{r.hechos.map((h, i) => <li key={i}>{h}</li>)}</ul> : null],
    ["Decisiones", r.decisiones?.length ? <ul style={{ margin:0, paddingLeft:18 }}>{r.decisiones.map((h, i) => <li key={i}>{h}</li>)}</ul> : null],
    ["Pendientes", r.pendientes?.length ? <ul style={{ margin:0, paddingLeft:18 }}>{r.pendientes.map((p, i) => <li key={i}>{p.que}{p.responsable ? <b> · {p.responsable}</b> : null}</li>)}</ul> : null],
    ["Sistemas", e.sistemas?.join(", ")], ["Procesos", e.procesos?.join(" · ")], ["Solicitudes de cambio", e.solicitudes?.join(" · ")], ["Tablas", e.tablas?.join(", ")], ["Pantallas", e.pantallas?.join(" · ")], ["Clientes", e.clientes?.join(", ")],
    ["Mencionado pero no existe en el BPA", r.no_encontrado?.join(", ")], ["Fecha del hecho", r.fecha_evento], ["Confianza", r.confianza],
    ["Procesado", f.procesado_at ? `${fecha(f.procesado_at)} · ${f.modelo} · ${Math.round((f.tokens_entrada || 0) / 1000)}k tokens` : null]].filter(([, v]) => v);
  return <div style={{ display:"grid", gridTemplateColumns: url ? "minmax(380px, 1.3fr) minmax(280px, 1fr)" : "1fr", gap:14, marginTop:8 }}>
    <div>
      {f.estado !== "listo" ? <div style={{ fontSize:12.5, color:DESIGN.muted }}>{f.estado === "error" ? `Error: ${f.error}` : "Todavía en proceso…"}</div> :
      <table style={{ width:"100%", borderCollapse:"collapse", background:"#fff", border:`1px solid ${DESIGN.border}` }}><tbody>
        {filas.map(([k, v]) => <tr key={k}><td style={{ ...td, width:200, color:DESIGN.muted, fontWeight:600, background:DESIGN.sunken }}>{k}</td><td style={{ ...td, lineHeight:1.55 }}>{v}</td></tr>)}
      </tbody></table>}
      {(r.texto_extraido || f.contenido) && <button onClick={() => setVerOriginal(v => !v)} style={{ background:"none", border:"none", padding:0, marginTop:8, color:"#334155", cursor:"pointer", fontFamily:DESIGN.font, fontSize:12 }}>{verOriginal ? "▾" : "▸"} {r.texto_extraido ? "Texto extraído" : "Contenido original"}</button>}
      {verOriginal && <pre style={{ whiteSpace:"pre-wrap", fontSize:12, fontFamily:DESIGN.font, background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:8, padding:"8px 12px", maxHeight:300, overflowY:"auto" }}>{r.texto_extraido || f.contenido}</pre>}
      <div style={{ display:"flex", gap:8, marginTop:10 }}>
        {onReprocesarOk && <button onClick={onReprocesar} style={{ ...btn, color:DESIGN.ink, background:DESIGN.sunken2 }}>↻ Reprocesar</button>}
        {onEliminar && <button onClick={onEliminar} style={{ ...btn, color:"#b91c1c", background:"#fff", border:"1px solid #fecaca" }}>Eliminar</button>}
      </div>
    </div>
    {url && (f.mime?.startsWith("image/") ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={f.archivo_nombre} style={{ width:"100%", borderRadius:8, border:`1px solid ${DESIGN.border}` }}/></a>
      : <a href={url} target="_blank" rel="noreferrer" style={{ fontSize:13, color:"#334155" }}>📄 Abrir {f.archivo_nombre}</a>)}
  </div>;
}

