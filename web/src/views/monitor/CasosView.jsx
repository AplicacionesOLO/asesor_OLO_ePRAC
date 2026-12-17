// ═════════════════════════════════════════════════════════════════════════
// MONITOR › Banco de casos. Casos resueltos (pregunta, evidencia, causa real y
// solución) para MEDIR la precisión del asesor: «Correr evaluación» pasa cada
// caso por el mismo análisis en segundo plano (sin dejarle ver las consultas del
// caso real) y un juez califica en qué posición quedó la causa real.
// Permiso: asesor.casos. Cada evaluación tiene costo (Monitor › Costos de IA).
// ═════════════════════════════════════════════════════════════════════════
import { useState, useEffect, useCallback } from "react";
import { supabase } from "../../lib/supabaseClient.js";
import { DESIGN, fecha, usd } from "../../lib/constants.js";
import { btn, th, td, input, Tarjeta, Kpi, Aviso, Vacio } from "../../components/ui.jsx";

const VACIO = { titulo:"", modo:"pruebas", tipo:"Funcional", cliente:"", objetivo:"", paises:[], pregunta:"", evidencia:"", causa_real:"", solucion:"", claves:"", consultas_excluidas:[], fuente:"" };
const PAISES = ["Costa Rica", "Venezuela", "Colombia"];
const pct = (n, t) => t ? `${Math.round(n * 100 / t)} %` : "—";
const POS = p => p === 1 ? ["1.º", "#15803d", "#ecfdf5"] : p > 1 && p <= 3 ? [`${p}.º`, "#a16207", "#fffbeb"] : p > 3 ? [`${p}.º`, "#b91c1c", "#fef2f2"] : ["No", "#b91c1c", "#fef2f2"];
const ESTADO = { en_cola:"En cola", analizando:"Analizando", listo:"Listo", error:"Error", corriendo:"Corriendo", cancelado:"Cancelada" };

// caso de la base → formulario, y al revés
const aFormulario = c => ({ ...VACIO, ...c, tipo:c.ficha?.tipo || "Funcional", cliente:c.ficha?.cliente || "", objetivo:c.ficha?.objetivo || "", paises:c.ficha?.paises || [],
  evidencia:(c.adjuntos || []).map(a => a.texto ? `### ${a.nombre || "evidencia"}\n${a.texto}` : "").filter(Boolean).join("\n\n"), claves:(c.claves || []).join(", "), solucion:c.solucion || "", fuente:c.fuente || "" });
function aFila(f) {
  const bloques = f.evidencia.trim() ? f.evidencia.split(/\n(?=### )/).map(b => { const m = b.match(/^### (.+)\n([\s\S]*)$/); return m ? { nombre:m[1].trim(), tipo:"texto", texto:m[2].trim() } : { nombre:"evidencia", tipo:"texto", texto:b.trim() }; }) : [];
  return { titulo:f.titulo.trim(), modo:f.modo, pregunta:f.pregunta.trim(), causa_real:f.causa_real.trim(), solucion:f.solucion.trim() || null, fuente:f.fuente.trim() || null,
    ficha: f.modo === "pruebas" ? { tipo:f.tipo, cliente:f.cliente.trim(), objetivo:f.objetivo.trim() || f.pregunta.trim().slice(0, 500) } : { paises:f.paises },
    adjuntos:bloques.filter(b => b.texto), claves:f.claves.split(",").map(x => x.trim()).filter(Boolean), consultas_excluidas:f.consultas_excluidas || [] };
}

export function CasosView() {
  const [casos, setCasos] = useState(null);
  const [evals, setEvals] = useState([]);
  const [sel, setSel] = useState(null);           // evaluación elegida
  const [res, setRes] = useState([]);             // sus resultados
  const [form, setForm] = useState(null);         // caso en edición
  const [abierto, setAbierto] = useState(null);   // resultado expandido
  const [etiqueta, setEtiqueta] = useState("");
  const [rep, setRep] = useState(3);              // repeticiones por caso (consistencia)
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(async () => {
    const [c, e] = await Promise.all([supabase.from("asesor_casos").select("*").order("id"), supabase.from("asesor_evaluaciones").select("*").order("id", { ascending:false }).limit(30)]);
    if (c.error) { setError(c.error.message); return; }
    setCasos(c.data); setEvals(e.data || []);
    setSel(s => s ?? e.data?.[0]?.id ?? null);
  }, []);
  const cargarRes = useCallback(async (id) => {
    if (!id) { setRes([]); return; }
    const [{ data }, { data: trabajos }] = await Promise.all([supabase.from("asesor_evaluacion_resultados").select("*").eq("evaluacion_id", id).order("id"),
      supabase.from("asesor_trabajos").select("id,fase,estado").eq("evaluacion_id", id)]);
    setRes((data || []).map(r => ({ ...r, fase:(trabajos || []).find(t => t.id === r.trabajo_id)?.fase })));
  }, []);
  useEffect(() => { const t = setTimeout(cargar, 0); return () => clearTimeout(t); }, [cargar]);
  useEffect(() => { const t = setTimeout(() => cargarRes(sel), 0); return () => clearTimeout(t); }, [sel, cargarRes]);
  // mientras haya una evaluación corriendo se refresca sola
  const corriendo = evals.some(e => e.estado === "corriendo");
  useEffect(() => { if (!corriendo) return; const i = setInterval(() => { cargar(); cargarRes(sel); }, 4000); return () => clearInterval(i); }, [corriendo, sel, cargar, cargarRes]);
  // «Agregar al banco de casos» desde una consulta del asesor
  useEffect(() => {
    const crudo = sessionStorage.getItem("caso_desde_consulta");
    if (!crudo) return;
    sessionStorage.removeItem("caso_desde_consulta");
    try { const c = JSON.parse(crudo); const t = setTimeout(() => setForm({ ...aFormulario({ ...c, titulo:"", causa_real:"" }), id:undefined }), 0); return () => clearTimeout(t); } catch { /* nada */ }
  }, []);

  const guardar = async () => {
    setError(null);
    const fila = aFila(form);
    if (fila.titulo.length < 3 || fila.pregunta.length < 5 || fila.causa_real.length < 5) { setError("Faltan el título, la pregunta o la causa real."); return; }
    if (fila.modo === "cambios" && !fila.ficha.paises.length) { setError("Elige al menos un país."); return; }
    const { error: e } = form.id ? await supabase.from("asesor_casos").update(fila).eq("id", form.id) : await supabase.from("asesor_casos").insert(fila);
    if (e) { setError(e.message); return; }
    setForm(null); cargar();
  };
  const alternar = async c => { await supabase.from("asesor_casos").update({ activo:!c.activo }).eq("id", c.id); cargar(); };
  const borrar = async c => { if (!confirm(`¿Eliminar el caso «${c.titulo}»? También se quitan sus resultados en las evaluaciones.`)) return; await supabase.from("asesor_casos").delete().eq("id", c.id); cargar(); };
  const evaluar = async () => {
    const activos = (casos || []).filter(c => c.activo).length;
    if (!confirm(`Se analizarán ${activos} caso${activos === 1 ? "" : "s"} × ${rep} = ${activos * rep} análisis a fondo (unos minutos cada uno, de a 2 a la vez; cerca de US$ 0.80 cada uno). ¿Continuar?`)) return;
    setOcupado(true); setError(null);
    const { data, error: e } = await supabase.functions.invoke("asesor", { body:{ accion:"evaluar", etiqueta, repeticiones:rep } });
    setOcupado(false);
    if (e || data?.error) { setError(data?.error || e.message); return; }
    setEtiqueta(""); setSel(data.evaluacion_id); cargar();
  };
  const cancelar = async id => { if (!confirm("¿Cancelar la evaluación? Los casos que ya terminaron quedan registrados.")) return;
    await supabase.functions.invoke("asesor", { body:{ accion:"cancelar_evaluacion", evaluacion_id:id } }); cargar(); cargarRes(id); };

  const ev = evals.find(e => e.id === sel);
  const ultima = evals.find(e => e.estado === "listo");
  const anterior = ultima && evals.find(e => e.estado === "listo" && e.id < ultima.id);
  const posicionesDe = casoId => res.filter(x => x.caso_id === casoId && x.estado === "listo").sort((a, b) => a.intento - b.intento).map(x => x.posicion);

  return <div style={{ display:"grid", gap:16 }}>
    {error && <Aviso tipo="error">{error}</Aviso>}
    <div style={{ display:"flex", gap:12, flexWrap:"wrap" }}>
      <Kpi etiqueta="Causa real en 1.er lugar" valor={ultima ? pct(ultima.top1, ultima.total - ultima.errores) : "—"} color="#15803d"
        nota={ultima ? `${ultima.top1} de ${ultima.total - ultima.errores} análisis${anterior ? ` · antes ${pct(anterior.top1, anterior.total - anterior.errores)}` : ""}` : "Aún no hay evaluaciones"}/>
      <Kpi etiqueta="Entre las 3 primeras" valor={ultima ? pct(ultima.top3, ultima.total - ultima.errores) : "—"} color="#a16207"
        nota={ultima ? `${ultima.top3} de ${ultima.total - ultima.errores}${anterior ? ` · antes ${pct(anterior.top3, anterior.total - anterior.errores)}` : ""}` : null}/>
      <Kpi etiqueta="Casos activos" valor={casos ? casos.filter(c => c.activo).length : "…"} nota={casos ? `${casos.length} en total` : null}/>
      <Kpi etiqueta="Costo de la última" valor={ultima ? usd(ultima.costo_usd) : "—"} nota={ultima ? fecha(ultima.created_at) : null}/>
    </div>

    <Tarjeta titulo="Evaluaciones" extra={<>
      <select value={rep} onChange={e => setRep(Number(e.target.value))} title="Cuántas veces se analiza cada caso: el mismo caso puede acertar una vez y fallar otra" style={{ ...input, width:150 }}>
        <option value={1}>1 vez por caso</option><option value={3}>3 veces por caso</option><option value={5}>5 veces por caso</option></select>
      <input value={etiqueta} onChange={e => setEtiqueta(e.target.value)} placeholder="Etiqueta (opcional): p. ej. «método v2»" maxLength={120} style={{ ...input, width:260 }}/>
      <button onClick={evaluar} disabled={ocupado || corriendo || !casos?.some(c => c.activo)}
        style={{ ...btn, color:"#fff", background: ocupado || corriendo || !casos?.some(c => c.activo) ? "#9ca3af" : DESIGN.navy }}>{corriendo ? "Evaluación en curso…" : ocupado ? "Iniciando…" : "Correr evaluación"}</button></>}>
      {!evals.length ? <Vacio>Todavía no hay evaluaciones. Agrega casos y pulsa «Correr evaluación»: cada caso se analiza a fondo y un juez revisa si el asesor dio con la causa real.</Vacio>
        : <div style={{ display:"flex", gap:6, flexWrap:"wrap", marginBottom:12 }}>
          {evals.map(e => <button key={e.id} onClick={() => setSel(e.id)} style={{ ...btn, fontWeight:600, fontSize:12, padding:"6px 10px", color: sel === e.id ? "#fff" : DESIGN.ink, background: sel === e.id ? DESIGN.navy : "#fff", border:`1px solid ${sel === e.id ? DESIGN.navy : DESIGN.borderStrong}` }}>
            #{e.id}{e.etiqueta ? ` · ${e.etiqueta}` : ""}{e.repeticiones > 1 ? ` · ×${e.repeticiones}` : ""} · {e.estado === "corriendo" ? `${e.terminados}/${e.total}` : e.estado === "listo" ? `${pct(e.top1, e.total - e.errores)} en 1.º` : ESTADO[e.estado]}</button>)}
        </div>}
      {ev && <>
        <div style={{ fontSize:12, color:DESIGN.muted, marginBottom:8, display:"flex", gap:12, flexWrap:"wrap", alignItems:"center" }}>
          <span>{fecha(ev.created_at)} · {ev.usuario || "—"} · modelo {ev.modelo || "—"} · {ev.razonamiento || ""}</span>
          <span>{ESTADO[ev.estado]} · {ev.terminados}/{ev.total} análisis{ev.repeticiones > 1 ? ` (${ev.repeticiones} por caso)` : ""} · 1.º: {ev.top1} · top 3: {ev.top3}{ev.errores ? ` · errores: ${ev.errores}` : ""} · {usd(ev.costo_usd)}</span>
          {ev.estado === "corriendo" && <button onClick={() => cancelar(ev.id)} style={{ ...btn, fontSize:11.5, padding:"4px 10px", color:"#991b1b", background:"#fff", border:"1px solid #fecaca" }}>Cancelar</button>}
        </div>
        <table style={{ width:"100%", borderCollapse:"collapse" }}>
          <thead><tr><th style={th}>Caso</th><th style={th}>Causa real</th><th style={th}>Posición</th><th style={th}>Causa principal del asesor</th><th style={th}>Tiempo</th><th style={th}>Costo</th></tr></thead>
          <tbody>{res.map(r => { const c = (casos || []).find(x => x.id === r.caso_id); const [p, col, bg] = POS(r.posicion);
            return [<tr key={r.id} onClick={() => setAbierto(abierto === r.id ? null : r.id)} style={{ cursor:"pointer" }}>
              <td style={{ ...td, fontWeight:600, maxWidth:220 }}>{c?.titulo || `Caso ${r.caso_id}`}{ev.repeticiones > 1 && <div style={{ fontWeight:400, fontSize:11.5, color:DESIGN.muted }}>intento {r.intento}</div>}</td>
              <td style={{ ...td, maxWidth:280, color:DESIGN.inkSoft }}>{String(c?.causa_real || "").slice(0, 160)}</td>
              <td style={td}>{r.estado === "listo" ? <span style={{ fontWeight:700, color:col, background:bg, borderRadius:6, padding:"2px 8px", fontSize:12 }}>{p}</span>
                : r.estado === "error" ? <span style={{ color:"#b91c1c" }}>Error</span> : <span style={{ color:DESIGN.muted }}>{ESTADO[r.estado]}</span>}</td>
              <td style={{ ...td, maxWidth:340, color:DESIGN.inkSoft }}>{r.estado === "listo" ? String(r.causa_principal || "").slice(0, 200) : r.estado === "error" ? String(r.error || "").slice(0, 200) : r.fase || ""}</td>
              <td style={{ ...td, whiteSpace:"nowrap" }}>{r.duracion_ms ? `${Math.round(r.duracion_ms / 1000)} s` : "—"}</td>
              <td style={{ ...td, whiteSpace:"nowrap" }}>{r.costo_usd != null ? usd(r.costo_usd, 3) : "—"}</td>
            </tr>,
            abierto === r.id && r.respuesta && <tr key={`${r.id}-d`}><td colSpan={6} style={{ ...td, background:DESIGN.sunken }}>
              <div style={{ fontSize:12.5, lineHeight:1.55, display:"grid", gap:8 }}>
                <div><b>Juicio:</b> {r.juicio}</div>
                <div><b>Resumen del asesor:</b> {r.respuesta.resumen}</div>
                {r.respuesta.causas_probables?.length > 0 && <div><b>Causas del asesor:</b><ol style={{ margin:"4px 0 0", paddingLeft:20 }}>{r.respuesta.causas_probables.map((x, i) => <li key={i}><b>{x.probabilidad}</b> · {x.causa}</li>)}</ol></div>}
                <div><b>Recomendación:</b> {r.respuesta.recomendacion}</div>
                <div style={{ color:DESIGN.muted }}>{(r.respuesta.herramientas || []).length} herramientas usadas: {[...new Set((r.respuesta.herramientas || []).map(h => h.herramienta))].join(", ")}</div>
              </div></td></tr>]; })}</tbody>
        </table>
      </>}
    </Tarjeta>

    <Tarjeta titulo="Casos" extra={!form && <button onClick={() => setForm({ ...VACIO })} style={{ ...btn, color:"#fff", background:DESIGN.navy }}>Nuevo caso</button>}>
      {form && <FormCaso form={form} setForm={setForm} onGuardar={guardar} onCancelar={() => setForm(null)}/>}
      {casos && !casos.length && !form && <Vacio>El banco está vacío. Agrega casos con la causa real confirmada por ePRAC o los técnicos del WMS; también puedes usar «Agregar al banco de casos» debajo de una respuesta del asesor.</Vacio>}
      {casos?.length > 0 && <table style={{ width:"100%", borderCollapse:"collapse", marginTop: form ? 16 : 0 }}>
        <thead><tr><th style={th}>Caso</th><th style={th}>Tipo</th><th style={th}>Causa real</th><th style={th}>En la evaluación elegida</th><th style={th}></th></tr></thead>
        <tbody>{casos.map(c => { const ps = posicionesDe(c.id);
          return <tr key={c.id} style={{ opacity: c.activo ? 1 : 0.5 }}>
            <td style={{ ...td, fontWeight:600 }}>{c.titulo}<div style={{ fontWeight:400, fontSize:11.5, color:DESIGN.muted }}>{c.fuente || ""}</div></td>
            <td style={{ ...td, whiteSpace:"nowrap" }}>{c.modo === "pruebas" ? `Prueba${c.ficha?.cliente ? ` · ${c.ficha.cliente}` : ""}` : `Cambio · ${(c.ficha?.paises || []).join(", ")}`}</td>
            <td style={{ ...td, color:DESIGN.inkSoft, maxWidth:420 }}>{String(c.causa_real).slice(0, 220)}</td>
            <td style={td}>{!ps.length ? <span style={{ color:DESIGN.muted }}>—</span> : <span style={{ display:"inline-flex", gap:4, flexWrap:"wrap" }}>{ps.map((p, i) => { const [pt, col, bg] = POS(p); return <span key={i} style={{ fontWeight:700, color:col, background:bg, borderRadius:6, padding:"2px 8px", fontSize:12 }}>{pt}</span>; })}</span>}</td>
            <td style={{ ...td, whiteSpace:"nowrap", textAlign:"right" }}>
              <button onClick={() => setForm(aFormulario(c))} style={{ ...btn, fontSize:11.5, padding:"4px 9px", color:DESIGN.ink, background:"#fff", border:`1px solid ${DESIGN.borderStrong}` }}>Editar</button>{" "}
              <button onClick={() => alternar(c)} style={{ ...btn, fontSize:11.5, padding:"4px 9px", color:DESIGN.ink, background:"#fff", border:`1px solid ${DESIGN.borderStrong}` }}>{c.activo ? "Desactivar" : "Activar"}</button>{" "}
              <button onClick={() => borrar(c)} style={{ ...btn, fontSize:11.5, padding:"4px 9px", color:"#991b1b", background:"#fff", border:"1px solid #fecaca" }}>Eliminar</button>
            </td></tr>; })}</tbody>
      </table>}
    </Tarjeta>
  </div>;
}

function FormCaso({ form, setForm, onGuardar, onCancelar }) {
  const set = (k, v) => setForm(f => ({ ...f, [k]:v }));
  const campo = { ...input, width:"100%" };
  const etq = (t, nota) => <div style={{ fontSize:12.5, fontWeight:600, color:DESIGN.ink, margin:"0 0 5px" }}>{t}{nota && <span style={{ fontWeight:400, color:DESIGN.muted }}> · {nota}</span>}</div>;
  return <div style={{ border:`1px solid ${DESIGN.border}`, borderRadius:10, padding:16, display:"grid", gap:14, background:DESIGN.sunken }}>
    <div style={{ display:"grid", gridTemplateColumns:"2fr 1fr", gap:12 }}>
      <div>{etq("Título")}<input value={form.titulo} onChange={e => set("titulo", e.target.value)} maxLength={200} placeholder="Ej.: Globalor · error al consolidar recepciones" style={campo}/></div>
      <div>{etq("Asesor")}<select value={form.modo} onChange={e => set("modo", e.target.value)} style={campo}><option value="pruebas">Asesor de pruebas</option><option value="cambios">Asesor de cambios</option></select></div>
    </div>
    {form.modo === "pruebas"
      ? <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 2fr", gap:12 }}>
          <div>{etq("Tipo de prueba")}<select value={form.tipo} onChange={e => set("tipo", e.target.value)} style={campo}><option>Funcional</option><option>Técnica</option></select></div>
          <div>{etq("Cliente")}<input value={form.cliente} onChange={e => set("cliente", e.target.value)} maxLength={80} placeholder="EPA, Cofersa, OLO, Comercializadoras…" style={campo}/></div>
          <div>{etq("Objetivo", "opcional")}<input value={form.objetivo} onChange={e => set("objetivo", e.target.value)} maxLength={2000} placeholder="Si se deja vacío se usa la pregunta" style={campo}/></div>
        </div>
      : <div>{etq("Países")}<div style={{ display:"flex", gap:14 }}>{PAISES.map(p => <label key={p} style={{ fontSize:13, display:"flex", gap:6, alignItems:"center" }}>
          <input type="checkbox" checked={form.paises.includes(p)} onChange={() => set("paises", form.paises.includes(p) ? form.paises.filter(x => x !== p) : [...form.paises, p])}/>{p}</label>)}</div></div>}
    <div>{etq("Pregunta", "tal como la haría quien prueba")}<textarea value={form.pregunta} onChange={e => set("pregunta", e.target.value)} rows={5} style={{ ...campo, resize:"vertical", lineHeight:1.5 }}/></div>
    <div>{etq("Evidencia", "texto de capturas, correos o archivos; un bloque por archivo empezando con «### nombre»")}
      <textarea value={form.evidencia} onChange={e => set("evidencia", e.target.value)} rows={5} placeholder={"### captura_error.png\nTexto leído: …"} style={{ ...campo, resize:"vertical", lineHeight:1.5, fontFamily:"ui-monospace, Consolas, monospace", fontSize:12 }}/></div>
    <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12 }}>
      <div>{etq("Causa real", "la que confirmaron ePRAC o los técnicos")}<textarea value={form.causa_real} onChange={e => set("causa_real", e.target.value)} rows={4} style={{ ...campo, resize:"vertical", lineHeight:1.5 }}/></div>
      <div>{etq("Solución", "opcional")}<textarea value={form.solucion} onChange={e => set("solucion", e.target.value)} rows={4} style={{ ...campo, resize:"vertical", lineHeight:1.5 }}/></div>
    </div>
    <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12 }}>
      <div>{etq("Palabras clave", "separadas por coma; ayudan al juez")}<input value={form.claves} onChange={e => set("claves", e.target.value)} placeholder="CONSOL, PROVEEDORES, 0117" style={campo}/></div>
      <div>{etq("Fuente", "opcional")}<input value={form.fuente} onChange={e => set("fuente", e.target.value)} placeholder="Correo de ePRAC del 17/12/2026" style={campo}/></div>
    </div>
    {form.consultas_excluidas?.length > 0 && <div style={{ fontSize:11.5, color:DESIGN.muted }}>Al evaluar, el asesor no verá las consultas {form.consultas_excluidas.join(", ")} (son las del caso real) ni sus correcciones.</div>}
    <div style={{ display:"flex", gap:8, justifyContent:"flex-end" }}>
      <button onClick={onCancelar} style={{ ...btn, color:DESIGN.ink, background:"#fff", border:`1px solid ${DESIGN.borderStrong}` }}>Cancelar</button>
      <button onClick={onGuardar} style={{ ...btn, color:"#fff", background:DESIGN.navy }}>{form.id ? "Guardar cambios" : "Agregar caso"}</button>
    </div>
  </div>;
}
