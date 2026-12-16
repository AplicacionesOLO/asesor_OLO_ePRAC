// ═══════════════════════════════════════════════════════════════════════════
// MONITOR › Costos de IA. Cada llamada a la IA (asesor de cambios y de pruebas,
// conocimiento abstracto, voz) queda en ia_uso con tokens y costo calculado con
// la tabla de precios. Aquí: gasto contra el tope, gasto por día y función,
// por modelo y por usuario, últimas llamadas, y (con costos.configurar) los
// topes, el modelo del asesor, la voz y los precios.
// ═══════════════════════════════════════════════════════════════════════════
import { useState, useEffect, useCallback, useMemo } from "react";
import { supabase } from "../../lib/supabaseClient.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import { DESIGN, fecha, usd } from "../../lib/constants.js";
import { btn, th, td, input, Tarjeta, Kpi, Aviso, Vacio } from "../../components/ui.jsx";

// Funciones en orden fijo de la paleta categórica (validada: CVD y visión normal OK; contraste bajo → hay tabla)
const FUNCIONES = {
  asesor_cambios: { l:"Asesor de cambios", c:"#257de0" },
  asesor_pruebas: { l:"Asesor de pruebas", c:"#f47230" },
  abstracto:      { l:"Conocimiento abstracto", c:"#00b894" },
  voz:            { l:"Voz", c:"#f2a600" },
  ingesta:        { l:"Ingesta", c:"#ee7fac" },
};
const fn = k => FUNCIONES[k] || { l:k, c:"#8a8a8a" };
const PERIODOS = { mes:"Este mes", "7d":"Últimos 7 días", "30d":"Últimos 30 días", anterior:"Mes anterior" };
function rango(p) {
  const h = new Date(), ini = new Date(h.getFullYear(), h.getMonth(), 1);
  if (p === "7d") return [new Date(h - 7 * 864e5), new Date(+h + 6e4)];
  if (p === "30d") return [new Date(h - 30 * 864e5), new Date(+h + 6e4)];
  if (p === "anterior") return [new Date(h.getFullYear(), h.getMonth() - 1, 1), ini];
  return [ini, new Date(+h + 6e4)];
}
const tokens = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e3 ? `${Math.round(n / 1e3)} k` : String(n || 0);

export function CostosIA() {
  const { puede } = useAuth();
  const [periodo, setPeriodo] = useState("mes");
  const [r, setR] = useState(null);
  const [ultimas, setUltimas] = useState([]);
  const [error, setError] = useState(null);

  const cargar = useCallback(async () => {
    const [a, b] = rango(periodo);
    const [res, ult] = await Promise.all([
      supabase.rpc("ia_resumen", { p_desde: a.toISOString(), p_hasta: b.toISOString() }),
      supabase.from("ia_uso").select("*").order("created_at", { ascending:false }).limit(40)]);
    if (res.error) { setError(res.error.message); return; }
    setError(null); setR(res.data); setUltimas(ult.data || []);
  }, [periodo]);
  useEffect(() => { const t = setTimeout(cargar, 0); const i = setInterval(cargar, 60000); return () => { clearTimeout(t); clearInterval(i); }; }, [cargar]);

  if (error) return <Aviso tipo="error">{error}</Aviso>;
  if (!r) return <Vacio>Cargando costos…</Vacio>;
  const mes = r.mes || {}, pct = mes.tope_mes ? Math.min(100, 100 * mes.gastado_mes / mes.tope_mes) : 0;
  const t = r.total;
  return <div style={{ display:"grid", gap:14 }}>
    <div style={{ display:"flex", gap:10, flexWrap:"wrap" }}>
      <div style={{ flex:"2 1 300px", background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:10, padding:"10px 14px" }}>
        <div style={{ fontSize:12, color:DESIGN.inkSoft }}>Gasto de IA de este mes</div>
        <div style={{ fontSize:26, fontWeight:800, color:DESIGN.ink, fontVariantNumeric:"tabular-nums" }}>{usd(mes.gastado_mes)} <span style={{ fontSize:13, fontWeight:500, color:DESIGN.muted }}>de {usd(mes.tope_mes, 0)}</span></div>
        <div role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} style={{ height:8, background:DESIGN.sunken2, borderRadius:999, marginTop:6, overflow:"hidden" }}>
          <div style={{ width:`${pct}%`, height:"100%", background: pct >= 100 ? "#b91c1c" : pct >= 80 ? "#b45309" : "#7c3aed", borderRadius:999 }}/></div>
        <div style={{ fontSize:11.5, color: pct >= 80 ? "#b45309" : DESIGN.muted, marginTop:4 }}>{pct >= 100 ? "⛔ Tope alcanzado: el asesor no responde hasta subirlo o hasta el próximo mes." : pct >= 80 ? `⚠ ${Math.round(pct)} % del tope` : `${Math.round(pct)} % del tope`} · tu gasto: {usd(mes.gastado_usuario)}{Number(mes.tope_usuario) > 0 ? ` de ${usd(mes.tope_usuario, 0)}` : ""}</div>
      </div>
      <Kpi valor={usd(t.costo)} etiqueta={`Gasto · ${PERIODOS[periodo].toLowerCase()}`} color="#7c3aed"/>
      <Kpi valor={t.llamadas} etiqueta="Llamadas a la IA" color="#257de0" nota={t.llamadas ? `${usd(t.costo / t.llamadas, 3)} en promedio` : null}/>
      <Kpi valor={tokens(t.entrada)} etiqueta="Tokens de entrada" color="#0f766e" nota={t.entrada ? `${Math.round(100 * t.cache / t.entrada)} % en caché` : null}/>
      <Kpi valor={tokens(t.salida)} etiqueta="Tokens de salida" color="#475569"/>
    </div>

    <Tarjeta titulo="Gasto por día y función (US$)" extra={<div role="tablist" style={{ display:"flex", gap:3, background:DESIGN.sunken2, borderRadius:8, padding:3 }}>
      {Object.entries(PERIODOS).map(([k, l]) => <button key={k} role="tab" aria-selected={periodo === k} onClick={() => setPeriodo(k)} style={{ fontSize:12, fontWeight: periodo === k ? 700 : 500, background: periodo === k ? "#fff" : "transparent", color:DESIGN.ink, border:"none", borderRadius:6, padding:"4px 10px", cursor:"pointer", fontFamily:DESIGN.font }}>{l}</button>)}</div>}>
      <Barras datos={r.por_dia} periodo={periodo}/>
    </Tarjeta>

    <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit, minmax(320px, 1fr))", gap:14 }}>
      <Tabla titulo="Por función" filas={r.por_funcion} cols={[["Función", x => <span><span style={{ display:"inline-block", width:9, height:9, borderRadius:2, background:fn(x.funcion).c, marginRight:6 }}/>{fn(x.funcion).l}</span>],
        ["Costo", x => usd(x.costo, 3), true], ["Llamadas", x => x.llamadas, true], ["Prom.", x => x.prom_ms ? `${Math.round(x.prom_ms / 1000)} s` : "—", true]]}/>
      <Tabla titulo="Por modelo" filas={r.por_modelo} cols={[["Modelo", x => <code>{x.modelo}</code>], ["Costo", x => usd(x.costo, 3), true], ["Llamadas", x => x.llamadas, true], ["Entrada / salida", x => `${tokens(x.entrada)} / ${tokens(x.salida)}`, true]]}/>
      <Tabla titulo="Por usuario" filas={r.por_usuario} cols={[["Usuario", x => x.usuario], ["Costo", x => usd(x.costo, 3), true], ["Llamadas", x => x.llamadas, true]]}/>
    </div>

    <Tarjeta titulo="Últimas llamadas">
      {!ultimas.length ? <Vacio>Todavía no hay llamadas registradas.</Vacio> : <div style={{ overflowX:"auto" }}><table style={{ width:"100%", borderCollapse:"collapse" }}>
        <thead><tr>{["Cuándo", "Función", "Usuario", "Modelo", "Tokens (ent. / caché / sal.)", "Duración", "Costo", "Estado"].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
        <tbody>{ultimas.map(u => <tr key={u.id}>
          <td style={{ ...td, whiteSpace:"nowrap" }}>{fecha(u.created_at)}</td><td style={td}>{fn(u.funcion).l}</td><td style={td}>{u.usuario || "—"}</td><td style={td}><code>{u.modelo}</code></td>
          <td style={{ ...td, fontVariantNumeric:"tabular-nums" }}>{tokens(u.tokens_entrada)} / {tokens(u.tokens_cache)} / {tokens(u.tokens_salida)}</td>
          <td style={td}>{u.duracion_ms ? `${Math.round(u.duracion_ms / 1000)} s` : "—"}</td>
          <td style={{ ...td, fontWeight:700, fontVariantNumeric:"tabular-nums" }}>{usd(u.costo_usd, 4)}</td>
          <td style={{ ...td, color: u.estado === "error" ? "#b91c1c" : u.estado === "en_curso" ? "#2563eb" : DESIGN.inkSoft }}>{u.estado === "en_curso" ? "● en curso" : u.estado}</td></tr>)}</tbody>
      </table></div>}
    </Tarjeta>
    {puede("costos.configurar") ? <Configuracion onGuardado={cargar}/> : <Precios editable={false}/>}
  </div>;
}

function Tabla({ titulo, filas, cols }) {
  return <Tarjeta titulo={titulo}>{!filas?.length ? <Vacio>Sin datos en el periodo.</Vacio> : <table style={{ width:"100%", borderCollapse:"collapse" }}>
    <thead><tr>{cols.map(([h, , der]) => <th key={h} style={{ ...th, textAlign: der ? "right" : "left" }}>{h}</th>)}</tr></thead>
    <tbody>{filas.map((x, i) => <tr key={i}>{cols.map(([h, f, der]) => <td key={h} style={{ ...td, textAlign: der ? "right" : "left", fontVariantNumeric:"tabular-nums" }}>{f(x)}</td>)}</tr>)}</tbody>
  </table>}</Tarjeta>;
}

// Barras apiladas por día (SVG): marcas finas, 2 px de separación entre segmentos, tooltip al pasar
function Barras({ datos, periodo }) {
  const [hover, setHover] = useState(null);
  const { dias, max, presentes } = useMemo(() => {
    const [a, b] = rango(periodo), m = new Map();
    for (let d = new Date(a); d < b; d = new Date(+d + 864e5)) m.set(d.toLocaleDateString("en-CA", { timeZone:"America/Costa_Rica" }), {});
    (datos || []).forEach(x => { const d = m.get(x.dia) || {}; d[x.funcion] = (d[x.funcion] || 0) + Number(x.costo); m.set(x.dia, d); });
    const dias = [...m.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([dia, v]) => ({ dia, v, total: Object.values(v).reduce((s, n) => s + n, 0) }));
    const presentes = Object.keys(FUNCIONES).filter(k => dias.some(d => d.v[k])).concat([...new Set((datos || []).map(x => x.funcion))].filter(k => !FUNCIONES[k]));
    return { dias, max: Math.max(0.01, ...dias.map(d => d.total)), presentes };
  }, [datos, periodo]);
  if (!dias.some(d => d.total > 0)) return <Vacio>No hubo gasto en el periodo.</Vacio>;
  const W = 900, H = 220, L = 44, B = 22, ancho = (W - L) / dias.length, bw = Math.max(3, Math.min(26, ancho * 0.62));
  const y = v => (H - B) - (v / max) * (H - B - 10);
  const marcas = [0, max / 2, max];
  return <div style={{ position:"relative" }}>
    {presentes.length > 1 && <div style={{ display:"flex", gap:14, flexWrap:"wrap", marginBottom:6, fontSize:12, color:DESIGN.inkSoft }}>
      {presentes.map(k => <span key={k}><span style={{ display:"inline-block", width:10, height:10, borderRadius:2, background:fn(k).c, marginRight:5, verticalAlign:-1 }}/>{fn(k).l}</span>)}</div>}
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width:"100%", height:"auto", display:"block" }} role="img" aria-label="Gasto diario de IA por función">
      {marcas.map((m, i) => <g key={i}><line x1={L} x2={W} y1={y(m)} y2={y(m)} stroke={DESIGN.sunken2}/><text x={L - 6} y={y(m) + 4} textAnchor="end" fontSize="11" fill={DESIGN.muted}>{m < 1 ? m.toFixed(2) : m.toFixed(1)}</text></g>)}
      {dias.map((d, i) => { const x = L + i * ancho + (ancho - bw) / 2; let base = H - B;
        const segs = presentes.filter(k => d.v[k]).map(k => { const h = Math.max(1, (d.v[k] / max) * (H - B - 10)); const s = { k, y: base - h, h }; base -= h + 2; return s; });
        return <g key={d.dia} onMouseEnter={() => setHover({ d, x: (x + bw / 2) / W })} onMouseLeave={() => setHover(null)}>
          <rect x={L + i * ancho} y={0} width={ancho} height={H - B} fill="transparent"/>
          {segs.map((s, j) => <rect key={s.k} x={x} y={s.y} width={bw} height={Math.max(1, s.h)} fill={fn(s.k).c} rx={j === segs.length - 1 ? 3 : 0} opacity={hover && hover.d !== d ? 0.45 : 1}/>)}
          {(dias.length <= 16 || i % Math.ceil(dias.length / 10) === 0) && <text x={x + bw / 2} y={H - 6} textAnchor="middle" fontSize="10.5" fill={DESIGN.muted}>{d.dia.slice(8)}/{d.dia.slice(5, 7)}</text>}
        </g>; })}
    </svg>
    {hover && <div style={{ position:"absolute", top:28, left:`${Math.min(78, Math.max(2, hover.x * 100 - 8))}%`, background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:8, boxShadow:DESIGN.shadowDialog, padding:"8px 10px", fontSize:12, pointerEvents:"none", minWidth:180 }}>
      <div style={{ fontWeight:700, color:DESIGN.ink, marginBottom:4 }}>{new Date(hover.d.dia + "T12:00").toLocaleDateString("es-CR", { weekday:"short", day:"numeric", month:"short" })} · {usd(hover.d.total, 3)}</div>
      {presentes.filter(k => hover.d.v[k]).map(k => <div key={k} style={{ display:"flex", gap:8, color:DESIGN.inkSoft }}><span><span style={{ display:"inline-block", width:8, height:8, borderRadius:2, background:fn(k).c, marginRight:5 }}/>{fn(k).l}</span><b style={{ marginLeft:"auto", color:DESIGN.ink }}>{usd(hover.d.v[k], 3)}</b></div>)}
    </div>}
  </div>;
}

function Configuracion({ onGuardado }) {
  const [c, setC] = useState(null);
  const [msg, setMsg] = useState(null);
  useEffect(() => { supabase.from("ia_config").select("*").eq("id", 1).maybeSingle().then(({ data }) => setC(data)); }, []);
  if (!c) return null;
  const voz = c.voz || {};
  const guardar = async () => {
    const { error } = await supabase.from("ia_config").update({ tope_mensual_usd:Number(c.tope_mensual_usd), tope_usuario_mensual_usd:Number(c.tope_usuario_mensual_usd), alerta_pct:Number(c.alerta_pct),
      bloquear_al_tope:c.bloquear_al_tope, modelo_asesor:c.modelo_asesor.trim(), voz:{ ...voz, limite_mensual_usd:Number(voz.limite_mensual_usd), max_minutos:Number(voz.max_minutos) } }).eq("id", 1);
    setMsg(error ? { tipo:"error", t:error.message } : { tipo:"ok", t:"Configuración guardada." }); onGuardado();
  };
  const campo = (l, v, set, extra = {}) => <label style={{ display:"grid", gap:4, fontSize:11.5, fontWeight:600, color:DESIGN.inkSoft }}>{l}<input value={v ?? ""} onChange={e => set(e.target.value)} style={{ ...input, width:150 }} {...extra}/></label>;
  return <>
    <Tarjeta titulo="Topes y modelo" extra={<button onClick={guardar} style={{ ...btn, background:"#7c3aed", color:"#fff" }}>Guardar</button>}>
      <div style={{ display:"flex", gap:14, flexWrap:"wrap", alignItems:"flex-end" }}>
        {campo("Tope del mes (US$)", c.tope_mensual_usd, v => setC({ ...c, tope_mensual_usd:v }), { type:"number", min:0 })}
        {campo("Tope por usuario (US$, 0 = sin tope)", c.tope_usuario_mensual_usd, v => setC({ ...c, tope_usuario_mensual_usd:v }), { type:"number", min:0 })}
        {campo("Alerta al (%)", c.alerta_pct, v => setC({ ...c, alerta_pct:v }), { type:"number", min:1, max:100 })}
        {campo("Modelo del asesor", c.modelo_asesor, v => setC({ ...c, modelo_asesor:v }))}
        {campo("Tope de la voz (US$/mes)", voz.limite_mensual_usd, v => setC({ ...c, voz:{ ...voz, limite_mensual_usd:v } }), { type:"number", min:0 })}
        {campo("Minutos máx. por llamada de voz", voz.max_minutos, v => setC({ ...c, voz:{ ...voz, max_minutos:v } }), { type:"number", min:1 })}
        <label style={{ display:"flex", gap:6, alignItems:"center", fontSize:12.5, color:DESIGN.inkSoft }}><input type="checkbox" checked={c.bloquear_al_tope} onChange={e => setC({ ...c, bloquear_al_tope:e.target.checked })}/> Bloquear la IA al llegar al tope</label>
        <label style={{ display:"flex", gap:6, alignItems:"center", fontSize:12.5, color:DESIGN.inkSoft }}><input type="checkbox" checked={voz.activo !== false} onChange={e => setC({ ...c, voz:{ ...voz, activo:e.target.checked } })}/> Voz activa</label>
      </div>
      {msg && <div style={{ marginTop:10 }}><Aviso tipo={msg.tipo}>{msg.t}</Aviso></div>}
      <div style={{ fontSize:11.5, color:DESIGN.muted, marginTop:8 }}>Última modificación: {fecha(c.updated_at)}. Todo cambio queda en la auditoría. El modelo debe existir en la tabla de precios para calcular el costo.</div>
    </Tarjeta>
    <Precios editable/>
  </>;
}

function Precios({ editable }) {
  const [filas, setFilas] = useState(null);
  const [msg, setMsg] = useState(null);
  const cargar = () => supabase.from("ia_modelos").select("*").order("tipo").order("modelo").then(({ data }) => setFilas(data || []));
  useEffect(() => { cargar(); }, []);
  if (!filas) return null;
  const COLS = [["entrada_usd_m", "Entrada"], ["entrada_cache_usd_m", "Entrada en caché"], ["salida_usd_m", "Salida"], ["audio_entrada_usd_m", "Audio entrada"], ["audio_salida_usd_m", "Audio salida"]];
  const guardar = async (f) => {
    const { error } = await supabase.from("ia_modelos").upsert({ ...f, modelo:f.modelo.trim(), updated_at:new Date().toISOString() });
    setMsg(error ? { tipo:"error", t:error.message } : { tipo:"ok", t:`Precio de ${f.modelo} guardado.` }); cargar();
  };
  return <Tarjeta titulo="Precios por millón de tokens (US$)" extra={editable && <button onClick={() => setFilas([...filas, { modelo:"", proveedor:"OpenAI", tipo:"texto", entrada_usd_m:0, entrada_cache_usd_m:0, salida_usd_m:0, audio_entrada_usd_m:0, audio_salida_usd_m:0, nuevo:true }])} style={{ ...btn, background:DESIGN.sunken2, color:DESIGN.ink }}>＋ Modelo</button>}>
    {msg && <div style={{ marginBottom:8 }}><Aviso tipo={msg.tipo}>{msg.t}</Aviso></div>}
    <div style={{ overflowX:"auto" }}><table style={{ width:"100%", borderCollapse:"collapse" }}>
      <thead><tr><th style={th}>Modelo</th><th style={th}>Tipo</th>{COLS.map(([, l]) => <th key={l} style={{ ...th, textAlign:"right" }}>{l}</th>)}<th style={th}>Nota</th>{editable && <th style={th}/>}</tr></thead>
      <tbody>{filas.map((f, i) => { const set = (k, v) => setFilas(filas.map((x, j) => j === i ? { ...x, [k]:v } : x));
        return <tr key={f.nuevo ? `n${i}` : f.modelo}>
          <td style={td}>{f.nuevo ? <input value={f.modelo} onChange={e => set("modelo", e.target.value)} style={{ ...input, width:150 }} placeholder="gpt-…"/> : <code>{f.modelo}</code>}</td>
          <td style={td}>{f.tipo}</td>
          {COLS.map(([k]) => <td key={k} style={{ ...td, textAlign:"right" }}>{editable ? <input type="number" step="0.01" min="0" value={f[k]} onChange={e => set(k, e.target.value)} style={{ ...input, width:80, textAlign:"right" }}/> : Number(f[k])}</td>)}
          <td style={{ ...td, fontSize:11.5, color:DESIGN.muted, maxWidth:260 }}>{f.nota || "—"}</td>
          {editable && <td style={td}><button onClick={() => guardar(Object.fromEntries(Object.entries(f).filter(([k]) => k !== "nuevo")))} style={{ ...btn, background:DESIGN.sunken2, color:DESIGN.ink, padding:"4px 10px" }}>Guardar</button></td>}
        </tr>; })}</tbody>
    </table></div>
    <div style={{ fontSize:11.5, color:DESIGN.muted, marginTop:8 }}>Precios de lista de OpenAI. Si OpenAI los cambia, actualízalos aquí: el costo de cada llamada se calcula con el precio vigente al momento de la llamada.</div>
  </Tarjeta>;
}
