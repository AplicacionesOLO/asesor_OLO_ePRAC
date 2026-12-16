// Markdown mínimo: títulos, viñetas, negritas y `código`
import { DESIGN } from "../lib/constants.js";

function inline(t) {
  return t.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((x, i) =>
    x.startsWith("**") ? <b key={i}>{inline(x.slice(2, -2))}</b>
    : x.startsWith("`") ? <code key={i} style={{ fontFamily:"'Courier New', monospace", fontSize:"0.92em", background:DESIGN.sunken2, borderRadius:3, padding:"0 4px" }}>{x.slice(1, -1)}</code>
    : x);
}

export function Markdown({ texto }) {
  const out = []; let lista = [];
  const cerrar = () => { if (lista.length) { out.push(<ul key={`ul${out.length}`} style={{ margin:"4px 0 10px", paddingLeft:20, display:"grid", gap:3 }}>{lista}</ul>); lista = []; } };
  (texto || "").split("\n").forEach((l, i) => {
    const m = l.match(/^(\s*)[-*]\s+(.*)$/), n = l.match(/^\s*\d+\.\s+(.*)$/), h = l.match(/^(#{1,4})\s+(.*)$/);
    if (m || n) { lista.push(<li key={i} style={{ fontSize:13, color:DESIGN.inkSoft, lineHeight:1.55, marginLeft: m && m[1].length ? 16 : 0 }}>{inline(m ? m[2] : n[1])}</li>); return; }
    cerrar();
    if (h) out.push(<div key={`h${i}`} style={{ fontSize: h[1].length <= 2 ? 15 : 13.5, fontWeight:700, color:DESIGN.ink, margin:"12px 0 4px" }}>{inline(h[2])}</div>);
    else if (l.trim()) out.push(<p key={`p${i}`} style={{ fontSize:13, color:DESIGN.inkSoft, lineHeight:1.6, margin:"4px 0" }}>{inline(l)}</p>);
  });
  cerrar();
  return <div>{out}</div>;
}
