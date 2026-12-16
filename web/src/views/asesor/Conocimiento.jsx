// ═══════════════════════════════════════════════════════════════════════════
// BASE DE CONOCIMIENTO — lo que sabe el asesor. Dos fuentes:
//  · del BPA (por su API, en vivo): estructura real de las tablas, pantallas de
//    eFlow / handheld / Torre de Control / SORTER / Softland, AppOLO, procesos,
//    reglas y contexto. Se mantiene en el BPA; aquí solo se consulta.
//  · del asesor (nativo): documentación ePRAC, interfaces, Excel, conocimiento
//    abstracto y conversaciones anteriores.
// Pasa por la Edge Function «conocimiento» (la llave del BPA no llega al navegador).
// ═══════════════════════════════════════════════════════════════════════════
import { useState, useEffect, useCallback } from "react";
import { supabase } from "../../lib/supabaseClient.js";
import { DESIGN, fecha } from "../../lib/constants.js";
import { th, td, btn, input, Tarjeta, Aviso, Vacio } from "../../components/ui.jsx";

const TIPOS_BPA = { tabla:"Tablas (estructura real de las bases)", pantalla_wms:"Pantallas de eFlow WMS", pantalla_hh:"Pantallas del handheld", pantalla_wmh:"Pantallas de Torre de Control",
  pantalla_sorter:"Pantallas del SORTER CLIRO", pantalla_softland:"Menús y pantallas de Softland", appolo:"AppOLO (módulos, manual, funciones, integraciones)", proceso:"Procesos (con pasos)", regla:"Reglas operativas", contexto:"Contexto (aplicaciones, clientes, brechas)" };
const TIPOS_ASESOR = { solicitud:"Solicitudes de cambio a ePRAC", desarrollo:"Documentación de desarrollos", estandar:"Estándares y plantillas de ePRAC", interfaz:"Especificaciones de interfaces",
  planilla:"Excel cargados (hojas de datos)", abstracto:"Conocimiento abstracto", consulta:"Conversaciones con el asesor (memoria)" };

const llamar = async (body) => {
  const { data, error } = await supabase.functions.invoke("conocimiento", { body });
  if (error || data?.error) throw new Error(data?.error || error.message);
  return data;
};

export function Conocimiento() {
  const [res, setRes] = useState(null);
  const [error, setError] = useState(null);
  const [tipo, setTipo] = useState(null);
  const [q, setQ] = useState("");
  const [busqueda, setBusqueda] = useState(null);
  const [doc, setDoc] = useState(null);

  useEffect(() => { llamar({ accion:"resumen" }).then(setRes).catch(e => setError(e.message)); }, []);
  const buscar = async e => {
    e?.preventDefault();
    if (!q.trim()) { setBusqueda(null); return; }
    setBusqueda({ cargando:true });
    try { setBusqueda({ filas: await llamar({ accion:"buscar", consulta:q.trim(), lim:20 }) }); } catch (x) { setBusqueda({ error:x.message }); }
  };
  const abrir = async (id, desde = 0) => {
    setDoc({ id, cargando:true });
    try { setDoc(await llamar({ accion:"documento", id, desde })); } catch (x) { setDoc({ id, error:x.message }); }
  };

  const bpaOk = res && !res.bpa?.error;
  const totBpa = bpaOk ? Object.values(res.bpa.tipos).reduce((n, t) => n + t.n, 0) : 0;
  const totAse = res ? Object.values(res.asesor).reduce((n, x) => n + x, 0) : 0;
  return <div style={{ display:"grid", gap:14 }}>
    {error && <Aviso tipo="error">{error}</Aviso>}
    {res?.bpa?.error && <Aviso tipo="alerta">No se pudo consultar la base de conocimiento del BPA: {res.bpa.error}. El asesor sigue funcionando con su documentación propia.</Aviso>}
    <form onSubmit={buscar} style={{ display:"flex", gap:8 }}>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar en la base de conocimiento del BPA: tabla, pantalla, proceso, regla…" style={{ ...input, flex:1 }}/>
      <button style={{ ...btn, background:DESIGN.ink, color:"#fff" }}>Buscar</button>
    </form>
    {busqueda && <Tarjeta titulo={`Resultados en el BPA${busqueda.filas ? ` · ${busqueda.filas.length}` : ""}`} extra={<button onClick={() => { setBusqueda(null); setQ(""); }} style={{ ...btn, background:DESIGN.sunken2, color:DESIGN.inkSoft }}>Cerrar</button>}>
      {busqueda.cargando ? <Vacio>Buscando…</Vacio> : busqueda.error ? <Aviso tipo="error">{busqueda.error}</Aviso> : !busqueda.filas?.length ? <Vacio>Sin resultados.</Vacio>
        : <div style={{ display:"grid", gap:6 }}>{busqueda.filas.map(d => <button key={d.id} onClick={() => abrir(d.id)} style={{ textAlign:"left", background:"none", border:`1px solid ${DESIGN.border}`, borderRadius:8, padding:"8px 10px", cursor:"pointer", fontFamily:DESIGN.font }}>
            <div style={{ fontSize:13, fontWeight:700, color:DESIGN.ink }}>{d.titulo} <span style={{ fontWeight:500, color:DESIGN.muted, fontSize:11.5 }}>· {TIPOS_BPA[d.tipo] || d.tipo}</span></div>
            <div style={{ fontSize:12, color:DESIGN.inkSoft, marginTop:2 }}>{String(d.fragmento || "").slice(0, 300)}</div></button>)}</div>}
    </Tarjeta>}

    {!res && !error ? <Vacio>Consultando el BPA…</Vacio> : res && <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit, minmax(340px, 1fr))", gap:14, alignItems:"start" }}>
      <Tarjeta titulo="Del BPA (por API, en vivo)" extra={bpaOk && <span style={{ fontSize:11.5, color:DESIGN.muted }}>{totBpa.toLocaleString("es-CR")} documentos · {res.bpa_ms} ms</span>}>
        <table style={{ width:"100%", borderCollapse:"collapse" }}>
          <thead><tr><th style={th}>Qué</th><th style={{ ...th, textAlign:"right" }}>Documentos</th><th style={th}>Actualizado</th></tr></thead>
          <tbody>{Object.entries(TIPOS_BPA).map(([k, l]) => { const t = res.bpa?.tipos?.[k];
            return <tr key={k} onClick={() => bpaOk && setTipo(k)} style={{ cursor: bpaOk ? "pointer" : "default", background: tipo === k ? "#f8fafc" : "transparent" }}>
              <td style={{ ...td, color: bpaOk ? "#1f2937" : DESIGN.ink }}>{l}</td><td style={{ ...td, textAlign:"right", fontWeight:700 }}>{t?.n ?? "—"}</td><td style={{ ...td, fontSize:11.5, color:DESIGN.muted }}>{fecha(t?.actualizado)}</td></tr>; })}</tbody>
        </table>
        <div style={{ fontSize:11.5, color:DESIGN.muted, marginTop:8 }}>Se mantiene en el BPA OLO (sus jobs de extracción). Haz clic en un tipo para ver sus documentos.</div>
      </Tarjeta>
      <Tarjeta titulo="Del asesor (nativo)" extra={<span style={{ fontSize:11.5, color:DESIGN.muted }}>{totAse.toLocaleString("es-CR")} documentos</span>}>
        <table style={{ width:"100%", borderCollapse:"collapse" }}>
          <thead><tr><th style={th}>Qué</th><th style={{ ...th, textAlign:"right" }}>Documentos</th></tr></thead>
          <tbody>{Object.entries(TIPOS_ASESOR).map(([k, l]) => <tr key={k}><td style={td}>{l}</td><td style={{ ...td, textAlign:"right", fontWeight:700 }}>{res.asesor[k] ?? 0}</td></tr>)}</tbody>
        </table>
        <div style={{ fontSize:11.5, color:DESIGN.muted, marginTop:8 }}>Se alimenta con Documentación oficial ePRAC (job «Documentación ePRAC»), Conocimiento abstracto y cada consulta al asesor.</div>
      </Tarjeta>
    </div>}
    {tipo && <ListaTipo key={tipo} tipo={tipo} onAbrir={abrir} onCerrar={() => setTipo(null)}/>}
    {doc && <div onClick={() => setDoc(null)} style={{ position:"fixed", inset:0, background:DESIGN.overlay, zIndex:900, display:"flex", justifyContent:"center", alignItems:"flex-start", padding:"5vh 16px", overflowY:"auto" }}>
      <div onClick={e => e.stopPropagation()} style={{ width:"min(900px,100%)", background:"#fff", borderRadius:14, padding:"16px 20px", boxShadow:DESIGN.shadowDialog }}>
        <div style={{ display:"flex", gap:10, alignItems:"center" }}>
          <div style={{ fontSize:15, fontWeight:700, color:DESIGN.ink }}>{doc.titulo || doc.id}</div>
          <button onClick={() => setDoc(null)} aria-label="Cerrar" style={{ marginLeft:"auto", background:"none", border:"none", fontSize:18, color:DESIGN.muted, cursor:"pointer" }}>✕</button>
        </div>
        {doc.cargando ? <Vacio>Cargando…</Vacio> : doc.error ? <Aviso tipo="error">{doc.error}</Aviso> : <>
          <div style={{ fontSize:11.5, color:DESIGN.muted, margin:"2px 0 10px" }}>{TIPOS_BPA[doc.tipo] || doc.tipo} · actualizado {fecha(doc.updated_at)} · {doc.total_caracteres?.toLocaleString("es-CR")} caracteres</div>
          <pre style={{ whiteSpace:"pre-wrap", fontFamily:DESIGN.font, fontSize:12.5, color:DESIGN.inkSoft, lineHeight:1.55, background:DESIGN.sunken, borderRadius:8, padding:"10px 12px", margin:0, maxHeight:"65vh", overflowY:"auto" }}>{doc.texto}</pre>
          {doc.siguiente != null && <button onClick={() => abrir(doc.id, doc.siguiente)} style={{ ...btn, marginTop:10, background:DESIGN.sunken2, color:DESIGN.ink }}>Seguir leyendo →</button>}
        </>}
      </div>
    </div>}
  </div>;
}

function ListaTipo({ tipo, onAbrir, onCerrar }) {
  const [filtro, setFiltro] = useState("");
  const [desde, setDesde] = useState(0);
  const [r, setR] = useState(null);
  const cargar = useCallback(() => {
    setR(null);
    llamar({ accion:"listar", tipo, desde, lim:100, filtro: filtro || undefined }).then(setR).catch(e => setR({ error:e.message }));
  }, [tipo, desde, filtro]);
  useEffect(() => { const t = setTimeout(cargar, 250); return () => clearTimeout(t); }, [cargar]);
  return <Tarjeta titulo={TIPOS_BPA[tipo]} extra={<>
    <input value={filtro} onChange={e => { setFiltro(e.target.value); setDesde(0); }} placeholder="Filtrar por título…" style={{ ...input, width:220 }}/>
    <button onClick={onCerrar} style={{ ...btn, background:DESIGN.sunken2, color:DESIGN.inkSoft }}>Cerrar</button></>}>
    {!r ? <Vacio>Cargando…</Vacio> : r.error ? <Aviso tipo="error">{r.error}</Aviso> : <>
      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill, minmax(280px, 1fr))", gap:4 }}>
        {r.documentos.map(d => <button key={d.id} onClick={() => onAbrir(d.id)} style={{ textAlign:"left", background:"none", border:"none", borderBottom:`1px solid ${DESIGN.sunken2}`, padding:"5px 4px", fontSize:12.5, color:"#1f2937", cursor:"pointer", fontFamily:DESIGN.font }}>{d.titulo}</button>)}
      </div>
      <div style={{ display:"flex", gap:8, alignItems:"center", marginTop:10, fontSize:12, color:DESIGN.muted }}>
        {desde + 1}–{Math.min(desde + 100, r.total)} de {r.total}
        <button disabled={desde === 0} onClick={() => setDesde(d => Math.max(0, d - 100))} style={{ ...btn, background:DESIGN.sunken2, color:DESIGN.ink, opacity: desde === 0 ? 0.4 : 1 }}>← Anteriores</button>
        <button disabled={desde + 100 >= r.total} onClick={() => setDesde(d => d + 100)} style={{ ...btn, background:DESIGN.sunken2, color:DESIGN.ink, opacity: desde + 100 >= r.total ? 0.4 : 1 }}>Siguientes →</button>
      </div></>}
  </Tarjeta>;
}
