// ═══════════════════════════════════════════════════════════════════════════
// ASESOR OLO ePRAC — estructura de la aplicación.
//  Login → (pendiente de aprobación) → barra lateral con las secciones que el
//  rol del usuario permite (matriz de permisos). La sección vive en el hash
//  (#/asesor, #/costos…) para poder compartir enlaces y usar «atrás».
// ═══════════════════════════════════════════════════════════════════════════
import { useState, useEffect, lazy, Suspense } from "react";
import { useAuth } from "./auth/AuthContext.jsx";
import { LoginScreen } from "./auth/LoginScreen.jsx";
import { PendingScreen } from "./auth/PendingScreen.jsx";
import { DESIGN } from "./lib/constants.js";
import logo from "./assets/olo-logo.png";

const AsesorView = lazy(() => import("./views/asesor/AsesorView.jsx").then(m => ({ default: m.AsesorView })));
const CostosIA = lazy(() => import("./views/monitor/CostosIA.jsx").then(m => ({ default: m.CostosIA })));
const Jobs = lazy(() => import("./views/monitor/Jobs.jsx").then(m => ({ default: m.Jobs })));
const Usuarios = lazy(() => import("./views/admin/Usuarios.jsx").then(m => ({ default: m.Usuarios })));
const MatrizPermisos = lazy(() => import("./views/admin/MatrizPermisos.jsx").then(m => ({ default: m.MatrizPermisos })));

// [id, etiqueta, ícono, permisos (basta uno), descripción del encabezado]
const MENU = [
  ["Asesor", [
    ["asesor", "Consultar al asesor", "💬", ["asesor.cambios", "asesor.pruebas"], "Cambios al WMS y pruebas funcionales y técnicas"],
    ["eprac", "Documentación oficial ePRAC", "📄", ["eprac.ver"], "Solicitudes de cambio, desarrollos, interfaces y Excel"],
    ["conocimiento", "Base de conocimiento", "📚", ["conocimiento.ver"], "Lo que sabe el asesor: del BPA (por API) y propio"],
    ["abstracto", "Conocimiento abstracto", "🧩", ["abstracto.ver"], "Correos, chats, capturas y notas que la IA clasifica"],
  ]],
  ["Monitor", [
    ["costos", "Costos de IA", "💲", ["costos.ver"], "Gasto de OpenAI por día, función, modelo y usuario"],
    ["jobs", "Jobs programados", "⏱", ["jobs.ver"], "Despachador, puente de datos y tareas de la nube"],
  ]],
  ["Administración", [
    ["usuarios", "Usuarios", "👥", ["usuarios.ver"], "Aprobar cuentas, asignar roles, invitaciones y auditoría"],
    ["permisos", "Roles y permisos", "🔐", ["usuarios.ver", "roles.administrar"], "Matriz de permisos: roles en columnas, permisos en filas"],
  ]],
];
const SECCIONES = MENU.flatMap(([, items]) => items);
const leerHash = () => window.location.hash.replace(/^#\/?/, "").split("?")[0];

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

  if (!actual) return <div style={{ maxWidth:520, margin:"12vh auto", padding:24, background:"#fff", border:`1px solid ${DESIGN.border}`, borderRadius:12, fontSize:14, lineHeight:1.6 }}>
    <b>Tu rol no tiene permisos asignados todavía.</b><br/>Pide a un administrador que te asigne permisos en «Roles y permisos».
    <div style={{ marginTop:14 }}><button onClick={salir} style={{ fontSize:13, border:`1px solid ${DESIGN.border}`, background:"#fff", borderRadius:7, padding:"6px 12px", cursor:"pointer" }}>Cerrar sesión</button></div></div>;

  const [id, titulo, , , desc] = actual;
  let vista;
  if (["asesor", "eprac", "conocimiento", "abstracto"].includes(id)) vista = <AsesorView seccion={id} verSol={verSol} setVerSol={setVerSol} irA={irA}/>;
  else if (id === "costos") vista = <CostosIA/>;
  else if (id === "jobs") vista = <Jobs/>;
  else if (id === "usuarios") vista = <Usuarios/>;
  else vista = <MatrizPermisos/>;

  return <div style={{ display:"flex", height:"100%" }}>
    <nav aria-label="Secciones" style={{ width: abierto ? 248 : 58, flexShrink:0, background:"#1e1b4b", color:"#e0e7ff", display:"flex", flexDirection:"column", transition:"width .15s", overflow:"hidden" }}>
      <div style={{ display:"flex", alignItems:"center", gap:10, padding:"14px 14px 10px" }}>
        <img src={logo} alt="OLO" style={{ height:26, filter:"brightness(0) invert(1)" }}/>
        {abierto && <div style={{ lineHeight:1.15 }}><div style={{ fontWeight:800, fontSize:14, color:"#fff" }}>Asesor ePRAC</div><div style={{ fontSize:11, color:"#a5b4fc" }}>OLO Logistics</div></div>}
        <button onClick={() => setAbierto(!abierto)} aria-label={abierto ? "Contraer menú" : "Expandir menú"} style={{ marginLeft:"auto", background:"none", border:"none", color:"#a5b4fc", cursor:"pointer", fontSize:16 }}>{abierto ? "«" : "»"}</button>
      </div>
      <div style={{ flex:1, overflowY:"auto", padding:"4px 8px" }}>
        {MENU.map(([grupo, items]) => { const its = items.filter(s => puede(...s[3])); if (!its.length) return null;
          return <div key={grupo} style={{ marginTop:12 }}>
            {abierto && <div style={{ fontSize:10.5, fontWeight:700, color:"#818cf8", letterSpacing:"0.08em", textTransform:"uppercase", padding:"0 8px 4px" }}>{grupo}</div>}
            {its.map(([sid, l, ic]) => { const on = sid === id;
              return <a key={sid} href={`#/${sid}`} title={l} aria-current={on ? "page" : undefined} style={{ display:"flex", alignItems:"center", gap:10, padding:"8px 10px", borderRadius:8, textDecoration:"none", fontSize:13.5, fontWeight: on ? 700 : 500,
                color: on ? "#fff" : "#c7d2fe", background: on ? "#4338ca" : "transparent", marginBottom:2, whiteSpace:"nowrap" }}><span style={{ width:18, textAlign:"center" }}>{ic}</span>{abierto && l}</a>; })}
          </div>; })}
      </div>
      <div style={{ borderTop:"1px solid #312e81", padding:"10px 14px", fontSize:12 }}>
        {abierto && <><div style={{ color:"#fff", fontWeight:700, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{perfil?.nombre || perfil?.email}</div>
          <div style={{ color:"#a5b4fc", marginBottom:6 }}>{perfil?.rol || "sin rol"}</div></>}
        <button onClick={salir} title="Cerrar sesión" style={{ background:"none", border:"1px solid #4338ca", color:"#c7d2fe", borderRadius:7, padding:"5px 10px", cursor:"pointer", fontSize:12 }}>{abierto ? "Cerrar sesión" : "⎋"}</button>
      </div>
    </nav>
    <main style={{ flex:1, overflowY:"auto", minWidth:0 }}>
      <header style={{ padding:"18px 26px 6px" }}>
        <h1 style={{ margin:0, fontSize:21, fontWeight:800, color:DESIGN.ink }}>{titulo}</h1>
        <div style={{ fontSize:13, color:DESIGN.muted, marginTop:2 }}>{desc}</div>
      </header>
      <div style={{ padding:"12px 26px 30px" }}>
        <Suspense fallback={<div style={{ color:DESIGN.muted, fontSize:13 }}>Cargando…</div>}>{vista}</Suspense>
      </div>
    </main>
  </div>;
}
