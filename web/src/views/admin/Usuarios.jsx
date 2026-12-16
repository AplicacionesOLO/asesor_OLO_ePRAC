// ═══════════════════════════════════════════════════════════════════════════
// ADMINISTRACIÓN › Usuarios: aprobar cuentas nuevas, asignar rol, deshabilitar,
// invitaciones (correos pre-aprobados con su rol) y auditoría de cambios.
// Ver: usuarios.ver · Cambiar: usuarios.administrar (lo verifica la base).
// ═══════════════════════════════════════════════════════════════════════════
import { useState, useEffect, useCallback } from "react";
import { supabase } from "../../lib/supabaseClient.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import { DESIGN, fecha } from "../../lib/constants.js";
import { btn, th, td, input, Tarjeta, Aviso, Vacio, Kpi } from "../../components/ui.jsx";

const ESTADO = { activo:["Activo","#15803d"], pendiente:["Pendiente","#b45309"], deshabilitado:["Deshabilitado","#b91c1c"] };

export function Usuarios() {
  const { puede, user } = useAuth();
  const admin = puede("usuarios.administrar");
  const [usuarios, setUsuarios] = useState(null);
  const [roles, setRoles] = useState([]);
  const [invit, setInvit] = useState([]);
  const [error, setError] = useState(null);
  const [filtro, setFiltro] = useState("");
  const [nueva, setNueva] = useState({ email:"", rol:"", nota:"" });

  const cargar = useCallback(async () => {
    const [u, r, i] = await Promise.all([
      supabase.from("profiles").select("*").order("estado").order("created_at", { ascending:false }),
      supabase.from("roles").select("clave,nombre,color").order("orden"),
      admin ? supabase.from("invitaciones").select("*").order("created_at", { ascending:false }) : { data: [] }]);
    if (u.error) { setError(u.error.message); return; }
    setUsuarios(u.data); setRoles(r.data || []); setInvit(i.data || []);
  }, [admin]);
  useEffect(() => { const t = setTimeout(cargar, 0); return () => clearTimeout(t); }, [cargar]);

  const actualizar = async (id, cambios) => {
    setError(null);
    const { error: e } = await supabase.from("profiles").update(cambios).eq("id", id);
    if (e) setError(e.message); cargar();
  };
  const aprobar = (u, rol) => { if (!rol) { setError("Elige un rol para aprobar la cuenta."); return; } actualizar(u.id, { rol, estado:"activo" }); };
  const invitar = async () => {
    const email = nueva.email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !nueva.rol) { setError("Escribe un correo válido y elige el rol."); return; }
    const { error: e } = await supabase.from("invitaciones").upsert({ email, rol:nueva.rol, nota:nueva.nota || null });
    if (e) { setError(e.message); return; }
    setNueva({ email:"", rol:"", nota:"" }); cargar();
  };
  const quitarInvitacion = async email => { await supabase.from("invitaciones").delete().eq("email", email); cargar(); };

  if (error && !usuarios) return <Aviso tipo="error">{error}</Aviso>;
  if (!usuarios) return <Vacio>Cargando usuarios…</Vacio>;
  const f = filtro.toLowerCase();
  const lista = usuarios.filter(u => !f || `${u.nombre} ${u.email} ${u.rol}`.toLowerCase().includes(f));
  const pendientes = usuarios.filter(u => u.estado === "pendiente");
  const nombreRol = k => roles.find(r => r.clave === k)?.nombre || k || "—";

  return <div style={{ display:"grid", gap:14 }}>
    <div style={{ display:"flex", gap:10, flexWrap:"wrap" }}>
      <Kpi valor={usuarios.filter(u => u.estado === "activo").length} etiqueta="Usuarios activos" color="#15803d"/>
      <Kpi valor={pendientes.length} etiqueta="Pendientes de aprobación" color="#b45309"/>
      <Kpi valor={invit.filter(i => !i.usada_at).length} etiqueta="Invitaciones sin usar" color="#111827"/>
    </div>
    {error && <Aviso tipo="error">{error}</Aviso>}

    {admin && pendientes.length > 0 && <Tarjeta titulo={`Por aprobar · ${pendientes.length}`} style={{ borderColor:"#fde68a" }}>
      {pendientes.map(u => <Aprobar key={u.id} u={u} roles={roles} onAprobar={aprobar} onRechazar={() => actualizar(u.id, { estado:"deshabilitado" })}/>)}
    </Tarjeta>}

    <Tarjeta titulo="Usuarios" extra={<input value={filtro} onChange={e => setFiltro(e.target.value)} placeholder="Buscar…" style={{ ...input, width:200 }}/>}>
      <div style={{ overflowX:"auto" }}><table style={{ width:"100%", borderCollapse:"collapse" }}>
        <thead><tr>{["Usuario", "Rol", "Estado", "Último acceso", "Alta"].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
        <tbody>{lista.map(u => { const [el, col] = ESTADO[u.estado] || [u.estado, DESIGN.muted], yo = u.id === user?.id;
          return <tr key={u.id}>
            <td style={td}><div style={{ fontWeight:700 }}>{u.nombre || "—"}{yo && <span style={{ fontWeight:500, color:DESIGN.muted }}> (tú)</span>}</div><div style={{ fontSize:11.5, color:DESIGN.muted }}>{u.email}</div></td>
            <td style={td}>{admin ? <select value={u.rol || ""} onChange={e => actualizar(u.id, { rol:e.target.value || null })} style={input}>
                <option value="">(sin rol)</option>{roles.map(r => <option key={r.clave} value={r.clave}>{r.nombre}</option>)}</select> : nombreRol(u.rol)}</td>
            <td style={td}>{admin && !yo ? <select value={u.estado} onChange={e => actualizar(u.id, { estado:e.target.value })} style={{ ...input, color:col, fontWeight:700 }}>
                {Object.entries(ESTADO).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select> : <b style={{ color:col }}>{el}</b>}</td>
            <td style={{ ...td, fontSize:12 }}>{fecha(u.ultimo_acceso)}</td>
            <td style={{ ...td, fontSize:12 }}>{fecha(u.created_at)}</td>
          </tr>; })}</tbody>
      </table></div>
    </Tarjeta>

    {admin && <Tarjeta titulo="Invitaciones">
      <div style={{ fontSize:12.5, color:DESIGN.inkSoft, marginBottom:10, lineHeight:1.5 }}>Un correo invitado entra <b>activo y con su rol</b> en cuanto crea su cuenta (no espera aprobación). Comparte con la persona el enlace de la aplicación.</div>
      <div style={{ display:"flex", gap:8, flexWrap:"wrap", marginBottom:12 }}>
        <input value={nueva.email} onChange={e => setNueva({ ...nueva, email:e.target.value })} placeholder="correo@ologistics.com" style={{ ...input, width:240 }}/>
        <select value={nueva.rol} onChange={e => setNueva({ ...nueva, rol:e.target.value })} style={input}><option value="">Rol…</option>{roles.map(r => <option key={r.clave} value={r.clave}>{r.nombre}</option>)}</select>
        <input value={nueva.nota} onChange={e => setNueva({ ...nueva, nota:e.target.value })} placeholder="Nota (opcional)" style={{ ...input, width:220 }}/>
        <button onClick={invitar} style={{ ...btn, background:"#111827", color:"#fff" }}>Invitar</button>
      </div>
      {!invit.length ? <Vacio>No hay invitaciones.</Vacio> : <table style={{ width:"100%", borderCollapse:"collapse" }}>
        <thead><tr>{["Correo", "Rol", "Nota", "Estado", ""].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
        <tbody>{invit.map(i => <tr key={i.email}><td style={td}>{i.email}</td><td style={td}>{nombreRol(i.rol)}</td><td style={{ ...td, color:DESIGN.inkSoft }}>{i.nota || "—"}</td>
          <td style={td}>{i.usada_at ? <span style={{ color:"#15803d", fontWeight:700 }}>Usada · {fecha(i.usada_at)}</span> : <span style={{ color:"#b45309", fontWeight:700 }}>Sin usar</span>}</td>
          <td style={td}><button onClick={() => quitarInvitacion(i.email)} style={{ background:"none", border:"none", color:"#b91c1c", cursor:"pointer", fontSize:12 }}>Quitar</button></td></tr>)}</tbody>
      </table>}
    </Tarjeta>}
    {admin && <Auditoria/>}
  </div>;
}

function Aprobar({ u, roles, onAprobar, onRechazar }) {
  const [rol, setRol] = useState("");
  return <div style={{ display:"flex", gap:10, alignItems:"center", flexWrap:"wrap", padding:"6px 0", borderBottom:`1px solid ${DESIGN.sunken2}` }}>
    <div style={{ flex:"1 1 240px" }}><b>{u.nombre || u.email}</b> <span style={{ color:DESIGN.muted, fontSize:12 }}>{u.email} · {fecha(u.created_at)}</span></div>
    <select value={rol} onChange={e => setRol(e.target.value)} style={input}><option value="">Rol…</option>{roles.map(r => <option key={r.clave} value={r.clave}>{r.nombre}</option>)}</select>
    <button onClick={() => onAprobar(u, rol)} style={{ ...btn, background:"#15803d", color:"#fff" }}>Aprobar</button>
    <button onClick={onRechazar} style={{ ...btn, background:DESIGN.sunken2, color:"#b91c1c" }}>Rechazar</button>
  </div>;
}

function Auditoria() {
  const [filas, setFilas] = useState(null);
  useEffect(() => { supabase.from("auditoria").select("*").order("created_at", { ascending:false }).limit(100).then(({ data }) => setFilas(data || [])); }, []);
  const texto = a => {
    const d = a.detalle || {};
    if (a.entidad === "permiso") return `${a.accion === "conceder" ? "Concedió" : "Quitó"} «${d.permiso}» al rol ${d.rol}`;
    if (a.entidad === "usuario") return `${d.email}: rol ${d.rol?.[0] ?? "—"} → ${d.rol?.[1] ?? "—"}, estado ${d.estado?.[0]} → ${d.estado?.[1]}`;
    if (a.entidad === "rol") return `Eliminó el rol ${d.nombre}`;
    if (a.entidad === "config") return "Cambió la configuración de costos de IA";
    return `${a.entidad} · ${a.accion}`;
  };
  return <Tarjeta titulo="Auditoría · últimos 100 cambios">
    {!filas ? <Vacio>Cargando…</Vacio> : !filas.length ? <Vacio>Sin cambios registrados.</Vacio> :
      <div style={{ display:"grid", gap:2, maxHeight:320, overflowY:"auto" }}>{filas.map(a => <div key={a.id} style={{ fontSize:12.5, color:DESIGN.inkSoft, padding:"4px 0", borderBottom:`1px solid ${DESIGN.sunken2}` }}>
        <span style={{ color:DESIGN.muted, fontSize:11.5 }}>{fecha(a.created_at)}</span> · {texto(a)}</div>)}</div>}
  </Tarjeta>;
}
