// AUTH · Inicio de sesión, registro (queda pendiente de aprobación) y recuperación
import { useState } from "react";
import { useAuth } from "./AuthContext.jsx";
import logo from "../assets/olo-logo.png";

const campo = { width:"100%", fontSize:13.5, padding:"10px 12px", border:"1px solid #e0e6ed", borderRadius:8, outline:"none", fontFamily:"inherit", color:"#1D1D1B", background:"#fff", boxSizing:"border-box" };
const etiqueta = { fontSize:11.5, fontWeight:600, color:"#475569", display:"block", margin:"14px 0 5px" };

function IconoGoogle() {
  return <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.9 32.9 29.4 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.6 6.1 29.6 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.7-.4-3.5z"/>
    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.6 15.9 18.9 13 24 13c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.6 6.1 29.6 4 24 4 16.3 4 9.6 8.3 6.3 14.7z"/>
    <path fill="#4CAF50" d="M24 44c5.4 0 10.3-2.1 14-5.4l-6.5-5.5C29.4 34.9 26.9 36 24 36c-5.3 0-9.9-3.1-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.9 2.5-2.5 4.6-4.7 6.1l6.5 5.5C40.5 36.9 44 31.4 44 24c0-1.3-.1-2.7-.4-3.5z"/>
  </svg>;
}

export function LoginScreen() {
  const { entrar, entrarConGoogle, registrarse, recuperar, error, setError } = useAuth();
  const [modo, setModo] = useState("entrar");             // entrar | registro
  const [email, setEmail] = useState("");
  const [nombre, setNombre] = useState("");
  const [pass, setPass] = useState("");
  const [pass2, setPass2] = useState("");
  const [ver, setVer] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState(null);
  const cambiar = m => { setModo(m); setError(null); setAviso(null); setPass(""); setPass2(""); };

  const enviar = async e => {
    e.preventDefault();
    setAviso(null);
    if (modo === "registro") {
      if (pass.length < 8) { setError("La contraseña debe tener al menos 8 caracteres."); return; }
      if (pass !== pass2) { setError("Las contraseñas no coinciden."); return; }
      setOcupado(true);
      const r = await registrarse(email.trim(), pass, nombre.trim());
      setOcupado(false);
      if (r) { setAviso(r.session ? null : `Cuenta creada. Si tu correo estaba invitado, ya puedes entrar; si no, un administrador debe aprobar tu acceso.`); if (!r.session) cambiar("entrar"); }
      return;
    }
    setOcupado(true); await entrar(email.trim(), pass); setOcupado(false);
  };
  const olvide = async () => {
    if (!email) { setError("Escribe primero tu correo."); return; }
    setOcupado(true);
    if (await recuperar(email.trim())) setAviso(`Te enviamos un correo a ${email} para restablecer la contraseña.`);
    setOcupado(false);
  };

  return <div style={{ minHeight:"100vh", display:"flex", alignItems:"center", justifyContent:"center", background:"linear-gradient(160deg,#f8fafc 0%,#f5f3ff 55%,#f0fdfa 100%)", fontFamily:"'Segoe UI','Helvetica Neue',system-ui,sans-serif", padding:"40px 20px" }}>
    <div style={{ width:"100%", maxWidth:390 }}>
      <div style={{ textAlign:"center", marginBottom:24 }}>
        <img src={logo} alt="OLO" style={{ height:52, display:"block", margin:"0 auto" }}/>
        <h1 style={{ margin:"14px 0 0", fontSize:22, fontWeight:800, color:"#1D1D1B" }}>Asesor OLO ePRAC</h1>
        <p style={{ margin:"4px 0 0", fontSize:12.5, color:"#64748b" }}>Cambios y pruebas del WMS eFlow · Documentación oficial ePRAC</p>
      </div>
      <form onSubmit={enviar} style={{ background:"#fff", border:"1px solid #e0e6ed", borderRadius:14, padding:"8px 26px 24px", boxShadow:"0 1px 3px rgba(0,0,0,0.04)" }}>
        <button type="button" disabled={ocupado} onClick={async () => { setOcupado(true); await entrarConGoogle(); setOcupado(false); }}
          style={{ width:"100%", marginTop:18, display:"flex", alignItems:"center", justifyContent:"center", gap:10, fontSize:14, fontWeight:600, color:"#1D1D1B", background:"#fff", border:"1px solid #d0d7e0", borderRadius:9, padding:"10px", cursor: ocupado ? "default" : "pointer", fontFamily:"inherit" }}>
          <IconoGoogle/> Continuar con Google</button>
        <div style={{ display:"flex", alignItems:"center", gap:10, margin:"16px 0 2px", fontSize:11.5, color:"#94a3b8" }}>
          <span style={{ flex:1, height:1, background:"#e0e6ed" }}/>o con correo<span style={{ flex:1, height:1, background:"#e0e6ed" }}/>
        </div>
        {modo === "registro" && <><label style={etiqueta} htmlFor="nombre">Nombre</label>
          <input id="nombre" value={nombre} onChange={e => setNombre(e.target.value)} placeholder="Nombre y apellido" style={campo} autoComplete="name"/></>}
        <label style={etiqueta} htmlFor="email">Correo electrónico</label>
        <input id="email" type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="tu@ologistics.com" style={campo} autoComplete="email"/>
        <label style={etiqueta} htmlFor="pass">Contraseña</label>
        <div style={{ position:"relative" }}>
          <input id="pass" type={ver ? "text" : "password"} required value={pass} onChange={e => setPass(e.target.value)} placeholder="••••••••" style={{ ...campo, paddingRight:44 }}
            autoComplete={modo === "registro" ? "new-password" : "current-password"}/>
          <button type="button" onClick={() => setVer(v => !v)} aria-label={ver ? "Ocultar contraseña" : "Mostrar contraseña"}
            style={{ position:"absolute", right:6, top:"50%", transform:"translateY(-50%)", background:"none", border:"none", cursor:"pointer", color:"#94a3b8", fontSize:12, padding:6 }}>{ver ? "Ocultar" : "Ver"}</button>
        </div>
        {modo === "registro" && <><label style={etiqueta} htmlFor="pass2">Repite la contraseña</label>
          <input id="pass2" type={ver ? "text" : "password"} required value={pass2} onChange={e => setPass2(e.target.value)} style={campo} autoComplete="new-password"/></>}
        {error && <div role="alert" style={{ marginTop:14, fontSize:12.5, color:"#991b1b", background:"#fef2f2", border:"1px solid #fecaca", borderRadius:8, padding:"8px 10px" }}>{error}</div>}
        {aviso && <div style={{ marginTop:14, fontSize:12.5, color:"#065f46", background:"#ecfdf5", border:"1px solid #a7f3d0", borderRadius:8, padding:"8px 10px" }}>{aviso}</div>}
        <button type="submit" disabled={ocupado} style={{ width:"100%", marginTop:18, fontSize:14, fontWeight:700, color:"#fff", background: ocupado ? "#a78bfa" : "#7c3aed", border:"none", borderRadius:9, padding:"11px", cursor: ocupado ? "default" : "pointer", fontFamily:"inherit" }}>
          {ocupado ? "Un momento…" : modo === "registro" ? "Crear cuenta" : "Entrar"}</button>
        <div style={{ display:"flex", justifyContent:"space-between", marginTop:14, fontSize:12.5 }}>
          {modo === "entrar" ? <>
            <button type="button" onClick={olvide} style={{ background:"none", border:"none", color:"#7c3aed", cursor:"pointer", padding:0, fontFamily:"inherit" }}>Olvidé mi contraseña</button>
            <button type="button" onClick={() => cambiar("registro")} style={{ background:"none", border:"none", color:"#475569", cursor:"pointer", padding:0, fontFamily:"inherit" }}>Crear cuenta</button>
          </> : <button type="button" onClick={() => cambiar("entrar")} style={{ background:"none", border:"none", color:"#7c3aed", cursor:"pointer", padding:0, fontFamily:"inherit" }}>Ya tengo cuenta: entrar</button>}
        </div>
      </form>
      <p style={{ textAlign:"center", fontSize:11.5, color:"#94a3b8", marginTop:16 }}>Las cuentas nuevas quedan pendientes hasta que un administrador las aprueba.</p>
    </div>
  </div>;
}
