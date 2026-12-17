// Piezas de interfaz compartidas
/* eslint-disable react-refresh/only-export-components -- estilos compartidos junto a sus componentes */
import { DESIGN } from "../lib/constants.js";

export const btn = { fontSize:12.5, fontWeight:700, border:"none", borderRadius:7, padding:"7px 13px", cursor:"pointer", fontFamily:DESIGN.font };
export const th = { textAlign:"left", fontSize:10.5, fontWeight:700, color:DESIGN.muted, letterSpacing:"0.06em", textTransform:"uppercase", padding:"8px 10px", borderBottom:`1px solid ${DESIGN.border}`, background:DESIGN.sunken };
export const td = { fontSize:12.5, color:DESIGN.ink, padding:"8px 10px", borderBottom:`1px solid ${DESIGN.border}`, verticalAlign:"top" };
export const input = { fontSize:13, padding:"7px 10px", border:`1px solid ${DESIGN.borderStrong}`, borderRadius:7, fontFamily:DESIGN.font, color:DESIGN.ink, background:"#fff", boxSizing:"border-box" };

export function Tarjeta({ titulo, extra, children, style }) {
  return <section style={{ background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:10, padding:"16px 18px", ...style }}>
    {(titulo || extra) && <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:10 }}>
      {titulo && <h3 style={{ margin:0, fontSize:14, fontWeight:650, color:DESIGN.ink }}>{titulo}</h3>}
      <div style={{ marginLeft:"auto", display:"flex", gap:8, alignItems:"center" }}>{extra}</div>
    </div>}
    {children}
  </section>;
}

export function Kpi({ valor, etiqueta, color = DESIGN.ink, nota }) {
  return <div style={{ flex:"1 1 160px", background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:10, padding:"12px 16px" }}>
    <div style={{ display:"flex", alignItems:"center", gap:7, fontSize:12, color:DESIGN.inkSoft }}>{color !== DESIGN.ink && <span style={{ width:7, height:7, borderRadius:"50%", background:color }}/>}{etiqueta}</div>
    <div style={{ fontSize:24, fontWeight:650, color:DESIGN.ink, fontVariantNumeric:"tabular-nums", marginTop:4 }}>{valor}</div>
    {nota && <div style={{ fontSize:11, color:DESIGN.muted, marginTop:2 }}>{nota}</div>}
  </div>;
}

export function Pestanas({ items, activa, onCambiar }) {
  return <div style={{ display:"flex", gap:4, borderBottom:`1px solid ${DESIGN.border}`, marginBottom:16, flexWrap:"wrap" }}>
    {items.map(([id, l]) => <button key={id} onClick={() => onCambiar(id)}
      style={{ fontSize:14, fontWeight: activa === id ? 700 : 500, color: activa === id ? DESIGN.ink : DESIGN.muted, background:"none", border:"none", borderBottom:`2px solid ${activa === id ? DESIGN.ink : "transparent"}`, padding:"8px 14px", cursor:"pointer", fontFamily:DESIGN.font, marginBottom:-1 }}>{l}</button>)}
  </div>;
}

export function Vacio({ children }) {
  return <div style={{ fontSize:13, color:DESIGN.muted, padding:"18px 4px" }}>{children}</div>;
}

export function Aviso({ tipo = "info", children }) {
  const c = { info:["#1f2937","#f8fafc","#e2e8f0"], ok:["#065f46","#ecfdf5","#a7f3d0"], error:["#991b1b","#fef2f2","#fecaca"], alerta:["#7a4f00","#fffbeb","#fde68a"] }[tipo];
  return <div style={{ fontSize:12.5, color:c[0], background:c[1], border:`1px solid ${c[2]}`, borderRadius:8, padding:"8px 12px", lineHeight:1.5 }}>{children}</div>;
}

// Dónde se cargó un archivo compartido con el BPA y si ya está en el otro proyecto
export function Origen({ f }) {
  if (!f || !f.origen) return null;
  const bpa = f.origen === "bpa";
  const [txt, punto, tip] = bpa ? ["BPA", "#6b7280", "Cargado en el BPA"]
    : f.sync_error ? ["Asesor", "#dc2626", `No se pudo enviar al BPA: ${f.sync_error}`]
    : f.sincronizado_at ? ["Asesor", "#16a34a", "Cargado aquí; ya está también en el BPA"]
    : ["Asesor", "#d97706", "Cargado aquí; se envía al BPA en la próxima sincronización (máx. 5 min)"];
  return <span title={tip} style={{ display:"inline-flex", alignItems:"center", gap:5, fontSize:11, fontWeight:600, color:"#374151", border:"1px solid #e5e7eb", borderRadius:5, padding:"1px 7px", marginLeft:6, verticalAlign:"middle", whiteSpace:"nowrap" }}>
    <span style={{ width:6, height:6, borderRadius:"50%", background:punto }}/>{txt}</span>;
}
