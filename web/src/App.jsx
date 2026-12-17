// ═══════════════════════════════════════════════════════════════════════════
// ASESOR OLO ePRAC — estructura de la aplicación.
//  Login → (pendiente de aprobación) → barra lateral con las secciones que el
//  rol del usuario permite (matriz de permisos). La sección vive en el hash
//  (#/cambios, #/pruebas, #/costos…) para poder compartir enlaces y usar «atrás».
// ═══════════════════════════════════════════════════════════════════════════
import { useState, useEffect, lazy, Suspense } from "react";
import { useAuth } from "./auth/AuthContext.jsx";
import { LoginScreen } from "./auth/LoginScreen.jsx";
import { PendingScreen } from "./auth/PendingScreen.jsx";
import { DESIGN } from "./lib/constants.js";
import { Icono } from "./components/iconos.jsx";
import logo from "./assets/olo-logo.png";

const AsesorView = lazy(() => import("./views/asesor/AsesorView.jsx").then(m => ({ default: m.AsesorView })));
const CostosIA = lazy(() => import("./views/monitor/CostosIA.jsx").then(m => ({ default: m.CostosIA })));
const CasosView = lazy(() => import("./views/monitor/CasosView.jsx").then(m => ({ default: m.CasosView })));
const Jobs = lazy(() => import("./views/monitor/Jobs.jsx").then(m => ({ default: m.Jobs })));
const Usuarios = lazy(() => import("./views/admin/Usuarios.jsx").then(m => ({ default: m.Usuarios })));
const Manuales = lazy(() => import("./views/asesor/Manuales.jsx").then(m => ({ default: m.Manuales })));
const MatrizPermisos = lazy(() => import("./views/admin/MatrizPermisos.jsx").then(m => ({ default: m.MatrizPermisos })));

// [id, etiqueta, ícono, permisos (basta uno), descripción del encabezado]
const MENU = [
  ["Asesores", [
    ["cambios", "Asesor de cambios", "cambios", ["asesor.cambios"], "Viabilidad, implicaciones y precedentes de un cambio en el WMS eFlow"],
    ["pruebas", "Asesor de pruebas", "pruebas", ["asesor.pruebas"], "Pruebas funcionales y técnicas con consulta en vivo a las bases de QA y producción"],
  ]],
  ["Conocimiento", [
    ["eprac", "Documentación ePRAC", "documento", ["eprac.ver"], "Solicitudes de cambio, desarrollos, interfaces y Excel"],
    ["conocimiento", "Base de conocimiento", "libro", ["conocimiento.ver"], "Lo que sabe el asesor: del BPA (por API) y propio"],
    ["manuales", "Manuales", "manual", ["manuales.ver"], "Manuales compartidos con el BPA-BOT"],
    ["abstracto", "Conocimiento abstracto", "capas", ["abstracto.ver"], "Correos, chats, capturas y notas que la IA clasifica"],
  ]],
  ["Monitor", [
    ["costos", "Costos de IA", "grafico", ["costos.ver"], "Gasto de OpenAI por día, función, modelo y usuario"],
    ["casos", "Banco de casos", "diana", ["asesor.casos"], "Casos resueltos para medir la precisión del asesor: evaluación automática con juez"],
    ["jobs", "Jobs programados", "reloj", ["jobs.ver"], "Despachador, puente de datos y tareas de la nube"],
  ]],
  ["Administración", [
    ["usuarios", "Usuarios", "usuarios", ["usuarios.ver"], "Aprobar cuentas, asignar roles, invitaciones y auditoría"],
    ["permisos", "Roles y permisos", "candado", ["usuarios.ver", "roles.administrar"], "Matriz de permisos: roles en columnas, permisos en filas"],
  ]],
];
const SECCIONES = MENU.flatMap(([, items]) => items);
const ALIAS = { asesor: "cambios" };                       // enlaces viejos (#/asesor)
const leerHash = () => { const h = window.location.hash.replace(/^#\/?/, "").split("?")[0]; return ALIAS[h] || h; };
const iniciales = t => (t || "?").split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map(p => p[0].toUpperCase()).join("");

export default function App() {
  const { cargando, user, activo, perfil, puede, salir } = useAuth();
  const [hash, setHash] = useState(leerHash);
  const [verSol, setVerSol] = useState(null);
  const [abierto, setAbierto] = useState(true);
  useEffect(() => { const f = () => setHash(leerHash()); window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); }, []);

  if (cargando) return <div style={{ display:"grid", placeItems:"center", height:"100%", color:DESIGN.muted, fontSize:14 }}>Cargando…</div>;
  if (!user) return <LoginScreen/>;
  if (!activo) return <PendingScreen/>;

  const visibles = SECCIONES.filter(s => puede(...s[3]));
  const actual = visibles.find(s => s[0] === hash) || visibles[0];
  const irA = id => { window.location.hash = `/${id}`; };

  if (!actual) return <div style={{ maxWidth:520, margin:"12vh auto", padding:24, background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:10, fontSize:14, lineHeight:1.6 }}>
    <b>Tu rol no tiene permisos asignados todavía.</b><br/>Pide a un administrador que te asigne permisos en «Roles y permisos».
    <div style={{ marginTop:14 }}><button onClick={salir} style={{ fontSize:13, border:`1px solid ${DESIGN.border}`, background:"#fff", borderRadius:7, padding:"6px 12px", cursor:"pointer" }}>Cerrar sesión</button></div></div>;

  const [id, titulo, , , desc] = actual;
  let vista;
  if (["cambios", "pruebas", "eprac", "conocimiento", "abstracto"].includes(id)) vista = <AsesorView key={id} seccion={id} verSol={verSol} setVerSol={setVerSol} irA={irA}/>;
  else if (id === "manuales") vista = <Manuales/>;
  else if (id === "costos") vista = <CostosIA/>;
  else if (id === "jobs") vista = <Jobs/>;
  else if (id === "casos") vista = <CasosView/>;
  else if (id === "usuarios") vista = <Usuarios/>;
  else vista = <MatrizPermisos/>;

  const nombre = perfil?.nombre || perfil?.email || "";
  return <div style={{ display:"flex", height:"100%", background:"#f7f7f8" }}>
    <nav aria-label="Secciones" style={{ width: abierto ? 244 : 60, flexShrink:0, background:"#fff", borderRight:"1px solid #e5e7eb", display:"flex", flexDirection:"column", transition:"width .15s", overflow:"hidden" }}>
      <div style={{ display:"flex", alignItems:"center", gap:10, height:60, padding:"0 14px", borderBottom:"1px solid #f0f0f2" }}>
        {abierto && <img src={logo} alt="OLO" style={{ height:24 }}/>}
        {abierto && <div style={{ lineHeight:1.15, borderLeft:"1px solid #e5e7eb", paddingLeft:10 }}>
          <div style={{ fontWeight:700, fontSize:13, color:"#111827" }}>Agente IA</div><div style={{ fontSize:11, color:"#6b7280" }}>OLO-WMS</div></div>}
        <button onClick={() => setAbierto(!abierto)} aria-label={abierto ? "Contraer menú" : "Expandir menú"} title={abierto ? "Contraer menú" : "Expandir menú"}
          style={{ marginLeft: abierto ? "auto" : 4, background:"none", border:"none", color:"#9ca3af", cursor:"pointer", padding:6, borderRadius:6, display:"grid", placeItems:"center" }}>
          <Icono n={abierto ? "contraer" : "expandir"} t={16}/></button>
      </div>
      <div style={{ flex:1, overflowY:"auto", padding:"6px 10px 12px" }}>
        {MENU.map(([grupo, items]) => { const its = items.filter(s => puede(...s[3])); if (!its.length) return null;
          return <div key={grupo} style={{ marginTop:14 }}>
            {abierto ? <div style={{ fontSize:10.5, fontWeight:600, color:"#9ca3af", letterSpacing:"0.08em", textTransform:"uppercase", padding:"0 10px 6px" }}>{grupo}</div>
                     : <div style={{ height:1, background:"#f0f0f2", margin:"0 6px 8px" }}/>}
            {its.map(([sid, l, ic]) => { const on = sid === id;
              return <a key={sid} href={`#/${sid}`} title={l} aria-current={on ? "page" : undefined}
                style={{ position:"relative", display:"flex", alignItems:"center", gap:11, padding:"8px 10px", borderRadius:7, textDecoration:"none", fontSize:13.5, fontWeight: on ? 600 : 500,
                  color: on ? "#111827" : "#4b5563", background: on ? "#f3f4f6" : "transparent", marginBottom:1, whiteSpace:"nowrap" }}>
                {on && <span style={{ position:"absolute", left:-10, top:8, bottom:8, width:3, borderRadius:"0 3px 3px 0", background:"#111827" }}/>}
                <span style={{ color: on ? "#111827" : "#9ca3af", display:"grid", placeItems:"center", flex:"none" }}><Icono n={ic} t={18}/></span>{abierto && l}</a>; })}
          </div>; })}
      </div>
      <div style={{ borderTop:"1px solid #f0f0f2", padding:"12px 14px", display:"flex", alignItems:"center", gap:10 }}>
        {abierto && <div aria-hidden="true" style={{ flex:"none", width:32, height:32, borderRadius:"50%", background:"#111827", color:"#fff", fontSize:12, fontWeight:600, display:"grid", placeItems:"center" }}>{iniciales(nombre)}</div>}
        {abierto && <div style={{ minWidth:0, flex:1, lineHeight:1.25 }}>
          <div style={{ fontSize:12.5, fontWeight:600, color:"#111827", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }} title={nombre}>{nombre}</div>
          <div style={{ fontSize:11.5, color:"#6b7280", textTransform:"capitalize" }}>{perfil?.rol || "sin rol"}</div></div>}
        <button onClick={salir} title="Cerrar sesión" aria-label="Cerrar sesión" style={{ background:"none", border:"none", color:"#9ca3af", cursor:"pointer", padding:6, borderRadius:6, display:"grid", placeItems:"center" }}><Icono n="salir" t={17}/></button>
      </div>
    </nav>
    <main style={{ flex:1, overflowY:"auto", minWidth:0 }}>
      <header style={{ height:60, display:"flex", alignItems:"center", gap:12, padding:"0 28px", background:"#fff", borderBottom:"1px solid #e5e7eb", position:"sticky", top:0, zIndex:5 }}>
        <div style={{ minWidth:0 }}>
          <h1 style={{ margin:0, fontSize:16, fontWeight:650, color:"#111827", letterSpacing:"-0.01em" }}>{titulo}</h1>
          <div style={{ fontSize:12.5, color:"#6b7280", whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>{desc}</div>
        </div>
      </header>
      <div style={{ padding:"20px 28px 32px" }}>
        <Suspense fallback={<div style={{ color:DESIGN.muted, fontSize:13 }}>Cargando…</div>}>{vista}</Suspense>
      </div>
    </main>
  </div>;
}
