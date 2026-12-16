// AUTH · Cuenta pendiente de aprobación o deshabilitada
import { useAuth } from "./AuthContext.jsx";

export function PendingScreen() {
  const { perfil, user, salir, recargarPermisos } = useAuth();
  const deshabilitada = perfil?.estado === "deshabilitado";
  return <div style={{ minHeight:"100vh", display:"flex", alignItems:"center", justifyContent:"center", background:"#f8fafc", fontFamily:"'Segoe UI',system-ui,sans-serif", padding:20 }}>
    <div style={{ maxWidth:440, background:"#fff", border:"1px solid #e2e8f0", borderRadius:14, padding:"28px 30px", textAlign:"center" }}>
      <div style={{ fontSize:32 }}>{deshabilitada ? "⛔" : "⏳"}</div>
      <h2 style={{ fontSize:18, margin:"8px 0 6px", color:"#0f172a" }}>{deshabilitada ? "Tu cuenta está deshabilitada" : "Tu cuenta está pendiente de aprobación"}</h2>
      <p style={{ fontSize:13.5, color:"#475569", lineHeight:1.6, margin:0 }}>
        {deshabilitada ? "Un administrador deshabilitó el acceso de esta cuenta. Si crees que es un error, contáctalo."
          : <>Entraste como <b>{user?.email}</b>. Un administrador debe aprobar tu acceso y asignarte un rol. Cuando lo haga, vuelve a revisar.</>}
      </p>
      <div style={{ display:"flex", gap:8, justifyContent:"center", marginTop:18 }}>
        {!deshabilitada && <button onClick={recargarPermisos} style={{ fontSize:13, fontWeight:700, color:"#fff", background:"#111827", border:"none", borderRadius:8, padding:"8px 14px", cursor:"pointer" }}>Volver a revisar</button>}
        <button onClick={salir} style={{ fontSize:13, fontWeight:600, color:"#475569", background:"#f1f5f9", border:"none", borderRadius:8, padding:"8px 14px", cursor:"pointer" }}>Salir</button>
      </div>
    </div>
  </div>;
}
