// ═══════════════════════════════════════════════════════════════════════════
// MANUALES — compartidos con el BPA-BOT en los dos sentidos.
//  Los del BPA llegan solos (job «sincronizar_bpa», cada 5 min); lo que se
//  carga aquí se envía al BPA y queda disponible para el BPA-BOT.
//  Permisos: manuales.ver · manuales.cargar · manuales.eliminar.
// ═══════════════════════════════════════════════════════════════════════════
import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "../../lib/supabaseClient.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import { DESIGN, fecha } from "../../lib/constants.js";
import { Tarjeta, Vacio, Aviso, Origen, th, td, btn } from "../../components/ui.jsx";

const MAX_MB = 50;
const kb = n => !n ? "" : n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const limpio = n => n.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_");

export function Manuales() {
  const { puede, perfil } = useAuth();
  const puedeCargar = puede("manuales.cargar"), puedeEliminar = puede("manuales.eliminar");
  const [filas, setFilas] = useState(null);
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState(null);
  const [subiendo, setSubiendo] = useState(false);
  const input = useRef(null);

  const cargar = useCallback(async () => {
    const { data, error } = await supabase.from("manuales").select("*").order("created_at", { ascending:false }).limit(500);
    if (error) setMsg({ tipo:"error", t:error.message }); else setFilas(data || []);
  }, []);
  useEffect(() => { const t = setTimeout(cargar, 0); return () => clearTimeout(t); }, [cargar]);

  const subir = async (lista) => {
    const archivos = [...lista]; if (!archivos.length) return;
    setSubiendo(true); setMsg(null);
    let ok = 0; const fallos = [];
    for (const f of archivos) {
      if (f.size > MAX_MB * 1048576) { fallos.push(`${f.name}: pesa más de ${MAX_MB} MB`); continue; }
      const path = `${Date.now()}_${limpio(f.name)}`;
      const up = await supabase.storage.from("manuales").upload(path, f, { contentType: f.type || undefined, upsert:false });
      if (up.error) { fallos.push(`${f.name}: ${up.error.message}`); continue; }
      const { error } = await supabase.from("manuales").insert({ titulo: f.name.replace(/\.[^.]+$/, ""), file_name: f.name, path, mime_type: f.type || null, size_bytes: f.size,
        subido_nombre: perfil?.nombre || perfil?.email || null });
      if (error) { fallos.push(`${f.name}: ${error.message}`); await supabase.storage.from("manuales").remove([path]); continue; }
      ok++;
    }
    setSubiendo(false);
    setMsg(fallos.length ? { tipo:"error", t:`${ok} cargado${ok === 1 ? "" : "s"}; con error: ${fallos.join(" · ")}` }
      : { tipo:"ok", t:`${ok} manual${ok === 1 ? "" : "es"} cargado${ok === 1 ? "" : "s"}. Se envía${ok === 1 ? "" : "n"} al BPA-BOT en la próxima sincronización (máximo 5 minutos).` });
    cargar();
  };
  const descargar = async (m) => {
    const { data, error } = await supabase.storage.from("manuales").createSignedUrl(m.path, 300, { download: m.file_name });
    if (error) { setMsg({ tipo:"error", t:`No se pudo descargar: ${error.message}` }); return; }
    window.open(data.signedUrl, "_blank", "noopener");
  };
  const eliminar = async (m) => {
    if (!confirm(`¿Quitar «${m.titulo || m.file_name}» de este proyecto?\n\nEn el BPA se mantiene: allá se quita desde el BPA.`)) return;
    const { error } = await supabase.from("manuales").delete().eq("id", m.id);
    if (error) { setMsg({ tipo:"error", t:error.message }); return; }
    await supabase.storage.from("manuales").remove([m.path]);
    cargar();
  };

  const n = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const vistas = (filas || []).filter(m => !q || [m.titulo, m.file_name, m.subido_nombre].some(x => n(x).includes(n(q))));

  return <div style={{ display:"grid", gap:16 }}>
    <Tarjeta titulo={`Manuales${filas ? ` · ${filas.length}` : ""}`} extra={<>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar…" aria-label="Buscar manuales"
        style={{ fontSize:13, padding:"7px 10px", border:"1px solid #d1d5db", borderRadius:7, fontFamily:DESIGN.font, width:220 }}/>
      {puedeCargar && <>
        <button onClick={() => input.current?.click()} disabled={subiendo} style={{ ...btn, color:"#fff", background: subiendo ? "#9ca3af" : "#111827" }}>{subiendo ? "Cargando…" : "Cargar manuales"}</button>
        <input ref={input} type="file" multiple accept=".pdf,.docx,.md,.txt,.xlsx,.pptx" style={{ display:"none" }} onChange={e => { subir(e.target.files); e.target.value = ""; }}/>
      </>}
    </>}>
      <div style={{ fontSize:12.5, color:DESIGN.muted, marginBottom:12, lineHeight:1.5 }}>
        Los manuales del BPA-BOT aparecen aquí solos y lo que cargues aquí también llega al BPA-BOT. La sincronización corre cada 5 minutos (job «Sincronización de archivos con el BPA»).
      </div>
      {msg && <div style={{ marginBottom:12 }}><Aviso tipo={msg.tipo}>{msg.t}</Aviso></div>}
      {filas === null ? <Vacio>Cargando…</Vacio> : !vistas.length ? <Vacio>{q ? "Ningún manual coincide con la búsqueda." : "Todavía no hay manuales."}</Vacio> :
        <table style={{ width:"100%", borderCollapse:"collapse" }}>
          <thead><tr>{["Manual", "Cargado", "Tamaño", ""].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
          <tbody>{vistas.map(m => <tr key={m.id}>
            <td style={{ ...td, fontWeight:600 }}>{m.titulo || m.file_name}<Origen f={m}/>
              <div style={{ fontSize:11.5, color:DESIGN.mutedSoft, fontWeight:400 }}>{m.file_name}</div></td>
            <td style={{ ...td, whiteSpace:"nowrap", color:DESIGN.inkSoft }}>{fecha(m.created_at)}<div style={{ fontSize:11.5, color:DESIGN.mutedSoft }}>{m.subido_nombre || ""}</div></td>
            <td style={{ ...td, whiteSpace:"nowrap", color:DESIGN.inkSoft }}>{kb(m.size_bytes)}</td>
            <td style={{ ...td, textAlign:"right", whiteSpace:"nowrap" }}>
              <button onClick={() => descargar(m)} style={{ ...btn, fontWeight:600, color:"#111827", background:"#fff", border:"1px solid #d1d5db", padding:"5px 11px" }}>Descargar</button>
              {puedeEliminar && <button onClick={() => eliminar(m)} style={{ ...btn, fontWeight:600, color:"#b91c1c", background:"none", padding:"5px 8px", marginLeft:4 }}>Quitar</button>}
            </td>
          </tr>)}</tbody>
        </table>}
    </Tarjeta>
  </div>;
}
