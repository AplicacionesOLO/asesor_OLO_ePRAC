// ═══════════════════════════════════════════════════════════════════════════
// ADMINISTRACIÓN › Roles y permisos — MATRIZ: roles en columnas, permisos en
// filas (agrupados por módulo). Cada celda marcada = una fila en rol_permisos.
// El administrador tiene todo siempre (columna bloqueada). Cada cambio se guarda
// al instante y queda en la auditoría. Editable con «roles.administrar».
// ═══════════════════════════════════════════════════════════════════════════
import { useState, useEffect, useCallback, Fragment } from "react";
import { supabase } from "../../lib/supabaseClient.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import { DESIGN } from "../../lib/constants.js";
import { btn, input, Aviso, Vacio } from "../../components/ui.jsx";

const clave = (r, p) => `${r}|${p}`;

export function MatrizPermisos() {
  const { puede, recargarPermisos } = useAuth();
  const editable = puede("roles.administrar");
  const [roles, setRoles] = useState(null);
  const [permisos, setPermisos] = useState([]);
  const [celdas, setCeldas] = useState(new Set());
  const [usuariosPorRol, setUsuariosPorRol] = useState({});
  const [guardando, setGuardando] = useState(new Set());
  const [error, setError] = useState(null);
  const [nuevo, setNuevo] = useState(null);          // formulario de rol nuevo / edición
  const [filtro, setFiltro] = useState("");

  const cargar = useCallback(async () => {
    const [r, p, rp, u] = await Promise.all([
      supabase.from("roles").select("*").order("orden").order("nombre"),
      supabase.from("permisos").select("*").order("orden"),
      supabase.from("rol_permisos").select("rol,permiso"),
      supabase.from("profiles").select("rol,estado")]);
    if (r.error || p.error || rp.error) { setError((r.error || p.error || rp.error).message); return; }
    setRoles(r.data); setPermisos(p.data);
    setCeldas(new Set(rp.data.map(x => clave(x.rol, x.permiso))));
    const c = {}; (u.data || []).filter(x => x.estado === "activo").forEach(x => { c[x.rol] = (c[x.rol] || 0) + 1; }); setUsuariosPorRol(c);
  }, []);
  useEffect(() => { const t = setTimeout(cargar, 0); return () => clearTimeout(t); }, [cargar]);

  // marca o desmarca un conjunto de celdas de un rol (una celda o un módulo entero)
  const cambiar = async (rol, perms, marcar) => {
    if (!editable || rol === "admin") return;
    const ks = perms.map(p => clave(rol, p)).filter(k => celdas.has(k) !== marcar);
    if (!ks.length) return;
    setError(null);
    setCeldas(c => { const n = new Set(c); ks.forEach(k => marcar ? n.add(k) : n.delete(k)); return n; });
    setGuardando(g => new Set([...g, ...ks]));
    const ps = ks.map(k => k.split("|")[1]);
    const { error: e } = marcar
      ? await supabase.from("rol_permisos").insert(ps.map(permiso => ({ rol, permiso })))
      : await supabase.from("rol_permisos").delete().eq("rol", rol).in("permiso", ps);
    setGuardando(g => { const n = new Set(g); ks.forEach(k => n.delete(k)); return n; });
    if (e) { setError(`No se guardó: ${e.message}`); cargar(); } else recargarPermisos();
  };

  const guardarRol = async () => {
    const f = nuevo; setError(null);
    if (!f.nombre?.trim()) { setError("El rol necesita un nombre."); return; }
    if (f.editando) {
      const { error: e } = await supabase.from("roles").update({ nombre: f.nombre.trim(), descripcion: f.descripcion || null, color: f.color }).eq("clave", f.clave);
      if (e) { setError(e.message); return; }
    } else {
      const k = (f.clave || f.nombre).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30);
      if (!/^[a-z][a-z0-9_]{1,30}$/.test(k)) { setError("La clave del rol debe empezar con una letra (solo letras, números y _)."); return; }
      const { error: e } = await supabase.from("roles").insert({ clave: k, nombre: f.nombre.trim(), descripcion: f.descripcion || null, color: f.color, orden: 50 });
      if (e) { setError(e.message.includes("duplicate") ? "Ya existe un rol con esa clave." : e.message); return; }
      // copiar permisos de otro rol
      if (f.copiar) {
        const ps = f.copiar === "admin" ? permisos.map(p => p.clave) : [...celdas].filter(c => c.startsWith(`${f.copiar}|`)).map(c => c.split("|")[1]);
        if (ps.length) await supabase.from("rol_permisos").insert(ps.map(permiso => ({ rol: k, permiso })));
      }
    }
    setNuevo(null); cargar();
  };
  const eliminarRol = async (r) => {
    if (!confirm(`¿Eliminar el rol «${r.nombre}»? Sus permisos se borran. Solo se puede si ningún usuario lo tiene asignado.`)) return;
    const { error: e } = await supabase.from("roles").delete().eq("clave", r.clave);
    if (e) setError(e.message); else cargar();
  };

  if (error && !roles) return <Aviso tipo="error">{error}</Aviso>;
  if (!roles) return <Vacio>Cargando la matriz…</Vacio>;
  const f = filtro.trim().toLowerCase();
  const visibles = permisos.filter(p => !f || `${p.nombre} ${p.clave} ${p.modulo} ${p.descripcion || ""}`.toLowerCase().includes(f));
  const modulos = [...new Set(visibles.map(p => p.modulo))];
  const tiene = (rol, p) => rol === "admin" || celdas.has(clave(rol, p));

  return <div style={{ display:"grid", gap:12 }}>
    <div style={{ display:"flex", gap:10, alignItems:"center", flexWrap:"wrap" }}>
      <div style={{ fontSize:13, color:DESIGN.inkSoft, lineHeight:1.5, flex:"1 1 420px" }}>
        Cada <b>columna</b> es un rol y cada <b>fila</b> un permiso. Marca una celda para dárselo; se guarda al instante y queda en la auditoría.
        El clic en el nombre de un módulo marca o desmarca todo ese módulo para el rol. El <b>Administrador</b> tiene todo, siempre.
        {!editable && <b> Solo lectura: no tienes el permiso «Crear roles y editar la matriz de permisos».</b>}
      </div>
      <input value={filtro} onChange={e => setFiltro(e.target.value)} placeholder="Filtrar permisos…" style={{ ...input, width:200 }}/>
      {editable && <button onClick={() => setNuevo({ nombre:"", descripcion:"", color:"#334155", copiar:"" })} style={{ ...btn, background:DESIGN.ink, color:"#fff" }}>＋ Nuevo rol</button>}
    </div>
    {error && <Aviso tipo="error">{error}</Aviso>}

    {nuevo && <div style={{ background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:10, padding:"12px 14px", display:"flex", gap:10, flexWrap:"wrap", alignItems:"flex-end" }}>
      <Campo l="Nombre"><input autoFocus value={nuevo.nombre} onChange={e => setNuevo({ ...nuevo, nombre:e.target.value })} style={{ ...input, width:200 }} placeholder="Ej.: Soporte ePRAC"/></Campo>
      <Campo l="Descripción"><input value={nuevo.descripcion || ""} onChange={e => setNuevo({ ...nuevo, descripcion:e.target.value })} style={{ ...input, width:320 }} placeholder="Para qué sirve este rol"/></Campo>
      <Campo l="Color"><input type="color" value={nuevo.color} onChange={e => setNuevo({ ...nuevo, color:e.target.value })} style={{ width:44, height:34, border:"none", background:"none", padding:0 }}/></Campo>
      {!nuevo.editando && <Campo l="Copiar permisos de"><select value={nuevo.copiar} onChange={e => setNuevo({ ...nuevo, copiar:e.target.value })} style={input}>
        <option value="">(ninguno)</option>{roles.map(r => <option key={r.clave} value={r.clave}>{r.nombre}</option>)}</select></Campo>}
      <button onClick={guardarRol} style={{ ...btn, background:"#111827", color:"#fff" }}>{nuevo.editando ? "Guardar" : "Crear rol"}</button>
      <button onClick={() => setNuevo(null)} style={{ ...btn, background:DESIGN.sunken2, color:DESIGN.inkSoft }}>Cancelar</button>
    </div>}

    <div style={{ background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:12, overflow:"auto", maxHeight:"calc(100vh - 250px)" }}>
      <table style={{ borderCollapse:"separate", borderSpacing:0, width:"100%", minWidth: 320 + roles.length * 120 }}>
        <thead>
          <tr>
            <th style={{ position:"sticky", top:0, left:0, zIndex:3, background:DESIGN.sunken, textAlign:"left", padding:"10px 14px", borderBottom:`1px solid ${DESIGN.border}`, borderRight:`1px solid ${DESIGN.border}`, fontSize:11, fontWeight:700, color:DESIGN.muted, letterSpacing:"0.06em", textTransform:"uppercase", minWidth:300 }}>
              Permiso <span style={{ fontWeight:500, textTransform:"none", letterSpacing:0 }}>· {permisos.length}</span></th>
            {roles.map(r => <th key={r.clave} scope="col" style={{ position:"sticky", top:0, zIndex:2, background:DESIGN.sunken, padding:"8px 6px", borderBottom:`1px solid ${DESIGN.border}`, borderTop:`3px solid ${r.color}`, minWidth:112, verticalAlign:"top" }}>
              <div style={{ fontSize:12.5, fontWeight:800, color:DESIGN.ink }} title={r.descripcion || ""}>{r.nombre}</div>
              <div style={{ fontSize:10.5, color:DESIGN.muted, fontWeight:500 }}>{usuariosPorRol[r.clave] || 0} usuario{usuariosPorRol[r.clave] === 1 ? "" : "s"} · {r.clave === "admin" ? permisos.length : permisos.filter(p => celdas.has(clave(r.clave, p.clave))).length}/{permisos.length}</div>
              {editable && r.clave !== "admin" && <div style={{ display:"flex", gap:6, justifyContent:"center", marginTop:3 }}>
                <button onClick={() => setNuevo({ ...r, editando:true })} title="Editar nombre, descripción y color" style={{ background:"none", border:"none", color:"#334155", cursor:"pointer", fontSize:11, padding:0 }}>Editar</button>
                {!r.es_sistema && <button onClick={() => eliminarRol(r)} title="Eliminar el rol" style={{ background:"none", border:"none", color:"#b91c1c", cursor:"pointer", fontSize:11, padding:0 }}>Eliminar</button>}
              </div>}
              {r.clave === "admin" && <div style={{ fontSize:10.5, color:DESIGN.muted, marginTop:3 }}>🔒 todo, siempre</div>}
            </th>)}
          </tr>
        </thead>
        <tbody>
          {modulos.map(m => { const ps = visibles.filter(p => p.modulo === m);
            return <Fragment key={m}>
              <tr>
                <th scope="rowgroup" style={{ position:"sticky", left:0, zIndex:1, background:"#f8fafc", textAlign:"left", padding:"7px 14px", fontSize:11.5, fontWeight:800, color:"#1f2937", letterSpacing:"0.04em", textTransform:"uppercase", borderBottom:`1px solid ${DESIGN.border}`, borderRight:`1px solid ${DESIGN.border}` }}>{m}</th>
                {roles.map(r => { const todos = ps.every(p => tiene(r.clave, p.clave)), alguno = ps.some(p => tiene(r.clave, p.clave));
                  return <td key={r.clave} style={{ background:"#f8fafc", textAlign:"center", borderBottom:`1px solid ${DESIGN.border}` }}>
                    {editable && r.clave !== "admin"
                      ? <button onClick={() => cambiar(r.clave, ps.map(p => p.clave), !todos)} title={todos ? `Quitar todo «${m}» a ${r.nombre}` : `Dar todo «${m}» a ${r.nombre}`}
                          style={{ background:"none", border:"none", cursor:"pointer", fontSize:11, color: todos ? "#1f2937" : alguno ? "#111827" : DESIGN.mutedSoft, fontWeight:700, fontFamily:DESIGN.font }}>{todos ? "todo ✓" : alguno ? "parcial" : "nada"}</button>
                      : <span style={{ fontSize:11, color:DESIGN.mutedSoft }}>{todos ? "todo" : alguno ? "parcial" : "—"}</span>}
                  </td>; })}
              </tr>
              {ps.map(p => <tr key={p.clave}>
                <th scope="row" style={{ position:"sticky", left:0, zIndex:1, background:"#fff", textAlign:"left", padding:"7px 14px", fontWeight:400, borderBottom:`1px solid ${DESIGN.sunken2}`, borderRight:`1px solid ${DESIGN.border}` }}>
                  <div style={{ fontSize:13, color:DESIGN.ink, fontWeight:600 }}>{p.nombre}{p.sensible && <span title="Permiso sensible" style={{ marginLeft:6, fontSize:10, fontWeight:700, color:"#b45309", background:"#fffbeb", border:"1px solid #fde68a", borderRadius:4, padding:"0 5px" }}>sensible</span>}</div>
                  <div style={{ fontSize:11, color:DESIGN.muted }}><code>{p.clave}</code>{p.descripcion ? ` · ${p.descripcion}` : ""}</div>
                </th>
                {roles.map(r => { const k = clave(r.clave, p.clave), on = tiene(r.clave, p.clave), bloqueado = !editable || r.clave === "admin";
                  return <td key={r.clave} style={{ textAlign:"center", borderBottom:`1px solid ${DESIGN.sunken2}`, background: on ? `${r.color}0d` : "transparent" }}>
                    <input type="checkbox" checked={on} disabled={bloqueado || guardando.has(k)} onChange={e => cambiar(r.clave, [p.clave], e.target.checked)}
                      aria-label={`${p.nombre} para ${r.nombre}`} style={{ width:17, height:17, accentColor:r.color, cursor: bloqueado ? "default" : "pointer" }}/>
                  </td>; })}
              </tr>)}
            </Fragment>; })}
        </tbody>
      </table>
    </div>
  </div>;
}

function Campo({ l, children }) {
  return <label style={{ display:"grid", gap:4, fontSize:11.5, fontWeight:600, color:DESIGN.inkSoft }}>{l}{children}</label>;
}
