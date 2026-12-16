// ═══════════════════════════════════════════════════════════════════════════
// MONITOR › Jobs programados. Tres motores:
//  · equipo     — los corre worker/despachador.js (tarea de Windows cada 5 min) en un
//                 equipo de la red de OLO: Documentación ePRAC…
//  · permanente — proceso con latido (puente de datos del Asesor de pruebas)
//  · nube       — los corre pg_cron dentro de la base, sin depender de ningún equipo
// Ver: jobs.ver · «Ejecutar ahora»: jobs.ejecutar · activar y frecuencia: jobs.configurar
// ═══════════════════════════════════════════════════════════════════════════
import { useState, useEffect, useCallback } from "react";
import { supabase } from "../../lib/supabaseClient.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import { DESIGN, fecha } from "../../lib/constants.js";
import { describir, siguiente, DIAS } from "../../lib/frecuencia.js";
import { btn, th, td, input, Tarjeta, Aviso, Vacio } from "../../components/ui.jsx";

const MOTOR = { equipo:["Equipo OLO", "#2563eb", "Lo corre el despachador en un equipo de la red de OLO"], permanente:["Permanente", "#0f766e", "Proceso que late cada 20 s; el despachador lo relanza si se cae"], nube:["Nube · pg_cron", "#7c3aed", "Corre dentro de la base de datos, sin depender de ningún equipo"] };
const ESTADO_RUN = { ok:["OK", "#15803d"], error:["Error", "#b91c1c"], omitido:["Omitido", "#64748b"], en_curso:["En curso", "#2563eb"] };
const hace = s => s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : s < 172800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} días`;

export function Jobs() {
  const { puede } = useAuth();
  const [jobs, setJobs] = useState(null);
  const [runs, setRuns] = useState([]);
  const [sel, setSel] = useState(null);
  const [error, setError] = useState(null);
  const [ahora, setAhora] = useState(() => Date.now());

  const cargar = useCallback(async () => {
    const [j, r] = await Promise.all([supabase.from("jobs").select("*").order("orden"), supabase.from("job_runs").select("*").order("inicio", { ascending:false }).limit(300)]);
    if (j.error) { setError(j.error.message); return; }
    setJobs(j.data); setRuns(r.data || []); setAhora(Date.now());
  }, []);
  useEffect(() => { const t = setTimeout(cargar, 0); const i = setInterval(cargar, 20000); return () => { clearTimeout(t); clearInterval(i); }; }, [cargar]);

  const actualizar = async (id, cambios) => {
    setError(null);
    const { error: e } = await supabase.from("jobs").update(cambios).eq("id", id);
    if (e) setError(e.message); cargar();
  };

  if (error && !jobs) return <Aviso tipo="error">{error}</Aviso>;
  if (!jobs) return <Vacio>Cargando jobs…</Vacio>;
  const desp = jobs.find(j => j.id === "despachador"), despVivo = desp?.ultima_revision && ahora - new Date(desp.ultima_revision) < 12 * 60000;
  const nube = jobs.find(j => j.id === "despachador_nube"), nubeViva = nube?.ultima_revision && ahora - new Date(nube.ultima_revision) < 12 * 60000;
  const seleccionado = jobs.find(j => j.id === sel);

  return <div style={{ display:"grid", gap:14 }}>
    {error && <Aviso tipo="error">{error}</Aviso>}
    {!despVivo && <Aviso tipo="alerta"><b>El despachador del equipo no ha revisado {desp?.ultima_revision ? `desde hace ${hace((ahora - new Date(desp.ultima_revision)) / 1000)}` : "nunca"}.</b> Los jobs «Equipo OLO» y el puente de datos no corren hasta que vuelva.
      Se instala una vez en un equipo de la red de OLO con <code>worker\instalar_tarea.cmd</code>.</Aviso>}
    {!nubeViva && <Aviso tipo="alerta">El despachador de la nube (pg_cron) no ha latido en los últimos minutos: los jobs «Nube» pueden estar detenidos.</Aviso>}
    <div style={{ background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:12, overflowX:"auto" }}>
      <table style={{ width:"100%", borderCollapse:"collapse" }}>
        <thead><tr>{["Job", "Motor", "Estado", "Frecuencia", "Última ejecución", "Próxima", "Última corrida", ""].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
        <tbody>{jobs.map(j => { const [ml, mc, md] = MOTOR[j.motor] || [j.motor, DESIGN.muted], c = j.config || {}, ult = runs.find(r => r.job_id === j.id);
          const latido = j.ultima_revision ? (ahora - new Date(j.ultima_revision)) / 1000 : null;
          const vivo = j.motor === "permanente" ? latido != null && latido < 90 : null;
          const prox = c.por_condicion ? "Cuando hay trabajo" : j.motor === "permanente" ? "Siempre encendido" : c.frecuencia && j.ultima_ejecucion ? fecha(siguiente(c.frecuencia, new Date(j.ultima_ejecucion))) : "—";
          const [el, ec] = ESTADO_RUN[ult?.estado] || ["—", DESIGN.muted];
          return <tr key={j.id} style={{ background: sel === j.id ? "#f5f3ff" : "transparent" }}>
            <td style={td}><button onClick={() => setSel(sel === j.id ? null : j.id)} style={{ background:"none", border:"none", padding:0, cursor:"pointer", textAlign:"left", fontFamily:DESIGN.font }}>
              <div style={{ fontWeight:700, color:"#5b21b6", fontSize:13 }}>{j.nombre}</div><div style={{ fontSize:11.5, color:DESIGN.muted, maxWidth:360 }}>{j.descripcion}</div></button></td>
            <td style={td}><span title={md} style={{ fontSize:11.5, fontWeight:700, color:mc, background:`${mc}12`, border:`1px solid ${mc}40`, borderRadius:6, padding:"2px 8px", whiteSpace:"nowrap" }}>{ml}</span>{j.equipo && <div style={{ fontSize:11, color:DESIGN.muted, marginTop:3 }}>{j.equipo}</div>}</td>
            <td style={td}>{vivo != null ? <b style={{ color: vivo ? "#15803d" : "#b91c1c" }}>{vivo ? "● Encendido" : "● Apagado"}</b>
              : puede("jobs.configurar") && !["despachador", "despachador_nube"].includes(j.id) ? <label style={{ display:"flex", gap:6, alignItems:"center", fontSize:12.5 }}><input type="checkbox" checked={!!c.activo} onChange={e => actualizar(j.id, { config:{ ...c, activo:e.target.checked } })}/>{c.activo ? "Activo" : "Inactivo"}</label>
              : <b style={{ color: c.activo ? "#15803d" : DESIGN.muted }}>{c.activo ? "Activo" : "Inactivo"}</b>}
              {latido != null && <div style={{ fontSize:11, color:DESIGN.muted }}>latido hace {hace(latido)}</div>}</td>
            <td style={{ ...td, whiteSpace:"nowrap" }}>{c.por_condicion ? "Por condición" : j.motor === "permanente" ? "—" : describir(c.frecuencia)}</td>
            <td style={{ ...td, fontSize:12, whiteSpace:"nowrap" }}>{fecha(j.ultima_ejecucion)}</td>
            <td style={{ ...td, fontSize:12, whiteSpace:"nowrap" }}>{prox}</td>
            <td style={{ ...td, fontSize:12 }}><b style={{ color:ec }}>{el}</b>{ult && <div style={{ color:DESIGN.muted, maxWidth:260 }}>{String(ult.mensaje || "").slice(0, 110)}</div>}</td>
            <td style={td}>{puede("jobs.ejecutar") && !["despachador", "despachador_nube"].includes(j.id) && <button disabled={j.ejecutar_ahora} onClick={() => actualizar(j.id, { ejecutar_ahora:true })}
              style={{ ...btn, background: j.ejecutar_ahora ? DESIGN.sunken2 : DESIGN.ink, color: j.ejecutar_ahora ? DESIGN.muted : "#fff", whiteSpace:"nowrap" }}>{j.ejecutar_ahora ? "En cola…" : j.motor === "permanente" ? "Reiniciar" : "Ejecutar ahora"}</button>}</td>
          </tr>; })}</tbody>
      </table>
    </div>
    {seleccionado && <Detalle j={seleccionado} runs={runs.filter(r => r.job_id === seleccionado.id)} editable={puede("jobs.configurar")} onGuardar={c => actualizar(seleccionado.id, { config:c })}/>}
  </div>;
}

function Detalle({ j, runs, editable, onGuardar }) {
  const [f, setF] = useState(j.config?.frecuencia || null);
  const [timeout, setTimeoutMin] = useState(j.config?.timeout_min ?? "");
  const conFrecuencia = j.motor !== "permanente" && !j.config?.por_condicion && !["despachador", "despachador_nube"].includes(j.id);
  return <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit, minmax(360px, 1fr))", gap:14, alignItems:"start" }}>
    <Tarjeta titulo={`${j.nombre} · configuración`}>
      <div style={{ fontSize:12.5, color:DESIGN.inkSoft, lineHeight:1.55 }}>{j.descripcion}</div>
      {j.ejecuta && <div style={{ fontSize:12, color:DESIGN.muted, marginTop:6 }}>Ejecuta: <code>{j.ejecuta}</code></div>}
      {conFrecuencia && <div style={{ display:"flex", gap:8, flexWrap:"wrap", alignItems:"flex-end", marginTop:12 }}>
        <label style={{ display:"grid", gap:4, fontSize:11.5, fontWeight:600, color:DESIGN.inkSoft }}>Frecuencia
          <select disabled={!editable} value={f?.tipo || ""} onChange={e => setF({ tipo:e.target.value, minutos:15, horas:1, hora:"07:00", dias:[1, 2, 3, 4, 5] })} style={input}>
            <option value="cada_minutos">Cada N minutos</option><option value="cada_horas">Cada N horas</option><option value="diaria">Diaria</option><option value="semanal">Semanal</option></select></label>
        {f?.tipo === "cada_minutos" && <input disabled={!editable} type="number" min="5" value={f.minutos} onChange={e => setF({ ...f, minutos:Number(e.target.value) })} style={{ ...input, width:80 }} aria-label="Minutos"/>}
        {f?.tipo === "cada_horas" && <input disabled={!editable} type="number" min="1" value={f.horas} onChange={e => setF({ ...f, horas:Number(e.target.value) })} style={{ ...input, width:80 }} aria-label="Horas"/>}
        {["diaria", "semanal"].includes(f?.tipo) && <input disabled={!editable} type="time" value={f.hora} onChange={e => setF({ ...f, hora:e.target.value })} style={input} aria-label="Hora"/>}
        {f?.tipo === "semanal" && <div style={{ display:"flex", gap:3 }}>{[1, 2, 3, 4, 5, 6, 7].map(d => { const on = f.dias?.includes(d);
          return <button key={d} disabled={!editable} onClick={() => setF({ ...f, dias: on ? f.dias.filter(x => x !== d) : [...(f.dias || []), d].sort() })}
            style={{ ...btn, padding:"5px 7px", background: on ? "#7c3aed" : DESIGN.sunken2, color: on ? "#fff" : DESIGN.inkSoft }}>{DIAS[d]}</button>; })}</div>}
      </div>}
      {j.motor === "equipo" && j.id !== "despachador" && <label style={{ display:"flex", gap:8, alignItems:"center", fontSize:12.5, color:DESIGN.inkSoft, marginTop:10 }}>Tiempo máximo (min)
        <input disabled={!editable} type="number" min="1" value={timeout} onChange={e => setTimeoutMin(e.target.value)} style={{ ...input, width:80 }}/></label>}
      {editable && (conFrecuencia || j.motor === "equipo") && <button onClick={() => onGuardar({ ...j.config, ...(conFrecuencia ? { frecuencia:f } : {}), ...(timeout !== "" ? { timeout_min:Number(timeout) } : {}) })} style={{ ...btn, background:"#7c3aed", color:"#fff", marginTop:12 }}>Guardar configuración</button>}
      {j.limitaciones?.length > 0 && <><div style={{ fontSize:11, fontWeight:700, color:DESIGN.muted, letterSpacing:"0.06em", textTransform:"uppercase", margin:"14px 0 4px" }}>Limitaciones</div>
        <ul style={{ margin:0, paddingLeft:18, fontSize:12.5, color:DESIGN.inkSoft, display:"grid", gap:3 }}>{j.limitaciones.map((l, i) => <li key={i}>{l}</li>)}</ul></>}
    </Tarjeta>
    <Tarjeta titulo={`Historial · ${runs.length}`}>
      {!runs.length ? <Vacio>Todavía no ha corrido.</Vacio> : <div style={{ maxHeight:380, overflowY:"auto" }}><table style={{ width:"100%", borderCollapse:"collapse" }}>
        <thead><tr>{["Inicio", "Estado", "Duración", "Disparo", "Mensaje"].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
        <tbody>{runs.map(r => { const [l, c] = ESTADO_RUN[r.estado] || [r.estado, DESIGN.muted];
          return <tr key={r.id}><td style={{ ...td, whiteSpace:"nowrap", fontSize:12 }}>{fecha(r.inicio)}</td><td style={td}><b style={{ color:c }}>{l}</b></td>
            <td style={{ ...td, fontSize:12 }}>{r.duracion_ms != null ? `${(r.duracion_ms / 1000).toFixed(1)} s` : "—"}</td><td style={{ ...td, fontSize:12 }}>{r.disparo || "—"}</td>
            <td style={{ ...td, fontSize:12, color:DESIGN.inkSoft }}>{r.mensaje}</td></tr>; })}</tbody>
      </table></div>}
    </Tarjeta>
  </div>;
}
