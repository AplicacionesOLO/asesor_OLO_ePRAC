// ═══════════════════════════════════════════════════════════════════════════
// AUTH · Inicio de sesión, registro (queda pendiente de aprobación) y recuperación.
// Izquierda: el agente (red neuronal animada y lo que hace). Derecha: formulario
// con correo + contraseña y, justo encima de «Entrar», el acceso con Google.
// ═══════════════════════════════════════════════════════════════════════════
import { useState } from "react";
import { useAuth } from "./AuthContext.jsx";
import { RedNeuronal } from "./RedNeuronal.jsx";
import logo from "../assets/olo-logo.png";
import "./login.css";

function IconoGoogle() {
  return <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.9 32.9 29.4 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.6 6.1 29.6 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.7-.4-3.5z"/>
    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.6 15.9 18.9 13 24 13c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.6 6.1 29.6 4 24 4 16.3 4 9.6 8.3 6.3 14.7z"/>
    <path fill="#4CAF50" d="M24 44c5.4 0 10.3-2.1 14-5.4l-6.5-5.5C29.4 34.9 26.9 36 24 36c-5.3 0-9.9-3.1-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.9 2.5-2.5 4.6-4.7 6.1l6.5 5.5C40.5 36.9 44 31.4 44 24c0-1.3-.1-2.7-.4-3.5z"/>
  </svg>;
}

const icono = d => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const CAPACIDADES = [
  { t: "Asesor de cambios", d: "Impacto en tablas, pantallas, procesos y reglas antes de tocar el WMS.",
    i: icono(<><path d="M12 3v3M12 18v3M4.2 7.5l2.6 1.5M17.2 15l2.6 1.5M4.2 16.5l2.6-1.5M17.2 9l2.6-1.5"/><circle cx="12" cy="12" r="3.2"/></>) },
  { t: "Pruebas funcionales y técnicas", d: "Casos de prueba y consultas en vivo contra la base de eFlow.",
    i: icono(<><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3"/><path d="M7.5 15h9"/></>) },
  { t: "Documentación oficial ePRAC", d: "Solicitudes, desarrollos e interfaces, citados en cada respuesta.",
    i: icono(<><path d="M5 4h10l4 4v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M14 4v5h5M8 13h8M8 17h5"/></>) },
];

export function LoginScreen() {
  const { entrar, entrarConGoogle, registrarse, recuperar, error, setError } = useAuth();
  const [modo, setModo] = useState("entrar");             // entrar | registro
  const [email, setEmail] = useState("");
  const [nombre, setNombre] = useState("");
  const [pass, setPass] = useState("");
  const [pass2, setPass2] = useState("");
  const [ver, setVer] = useState(false);
  const [ocupado, setOcupado] = useState(null);            // null | "correo" | "google"
  const [aviso, setAviso] = useState(null);
  const registro = modo === "registro";
  const cambiar = m => { setModo(m); setError(null); setAviso(null); setPass(""); setPass2(""); };

  const enviar = async e => {
    e.preventDefault();
    setAviso(null);
    if (registro) {
      if (pass.length < 8) { setError("La contraseña debe tener al menos 8 caracteres."); return; }
      if (pass !== pass2) { setError("Las contraseñas no coinciden."); return; }
      setOcupado("correo");
      const r = await registrarse(email.trim(), pass, nombre.trim());
      setOcupado(null);
      if (r) { setAviso(r.session ? null : "Cuenta creada. Si tu correo estaba invitado, ya puedes entrar; si no, un administrador debe aprobar tu acceso."); if (!r.session) cambiar("entrar"); }
      return;
    }
    setOcupado("correo"); await entrar(email.trim(), pass); setOcupado(null);
  };
  const conGoogle = async () => { setAviso(null); setOcupado("google"); await entrarConGoogle(); setOcupado(null); };
  const olvide = async () => {
    if (!email) { setError("Escribe primero tu correo."); return; }
    setOcupado("correo");
    if (await recuperar(email.trim())) setAviso(`Te enviamos un correo a ${email} para restablecer la contraseña.`);
    setOcupado(null);
  };

  return <div className="login">
    <aside className="login-hero">
      <RedNeuronal className="login-red"/>
      <div className="login-hero-contenido">
        <div className="login-marca">
          <strong>OLO · Asesor ePRAC</strong>
          <span className="login-estado"><i/>Agente en línea</span>
        </div>
        <div className="login-mensaje">
          <p className="login-ceja">Agente de IA · WMS eFlow</p>
          <h2 className="login-titulo">Piensa cada cambio.<br/><span>Responde lo clave.</span></h2>
          <p className="login-bajada">Razona sobre la documentación oficial ePRAC, la base de conocimiento del BPA y los datos en vivo para darte respuestas precisas y accionables.</p>
          <ul className="login-capacidades">
            {CAPACIDADES.map(c => <li key={c.t}>{c.i}<div><b>{c.t}</b><small>{c.d}</small></div></li>)}
          </ul>
        </div>
        <div className="login-pie">© {new Date().getFullYear()} OLO Logistics</div>
      </div>
    </aside>

    <main className="login-panel">
      <form className="login-card" onSubmit={enviar}>
        <img src={logo} alt="OLO" className="login-logo"/>
        <h1>{registro ? "Crea tu cuenta" : "Bienvenido"}</h1>
        <p className="login-sub">{registro ? "Regístrate para consultar al asesor." : "Inicia sesión para consultar al asesor."}</p>

        {registro && <>
          <label className="login-etiqueta" htmlFor="nombre">Nombre</label>
          <input id="nombre" className="login-campo" value={nombre} onChange={e => setNombre(e.target.value)} placeholder="Nombre y apellido" autoComplete="name"/>
        </>}

        <label className="login-etiqueta" htmlFor="email">Correo electrónico</label>
        <input id="email" className="login-campo" type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="tu@ologistics.com" autoComplete="email"/>

        <label className="login-etiqueta" htmlFor="pass">
          Contraseña
          {!registro && <button type="button" className="login-enlace" onClick={olvide} disabled={!!ocupado}>¿La olvidaste?</button>}
        </label>
        <div className="login-campo-caja">
          <input id="pass" className="login-campo" style={{ paddingRight: 64 }} type={ver ? "text" : "password"} required value={pass} onChange={e => setPass(e.target.value)}
            placeholder="••••••••" autoComplete={registro ? "new-password" : "current-password"}/>
          <button type="button" className="login-ver" onClick={() => setVer(v => !v)} aria-label={ver ? "Ocultar contraseña" : "Mostrar contraseña"}>{ver ? "Ocultar" : "Ver"}</button>
        </div>

        {registro && <>
          <label className="login-etiqueta" htmlFor="pass2">Repite la contraseña</label>
          <input id="pass2" className="login-campo" type={ver ? "text" : "password"} required value={pass2} onChange={e => setPass2(e.target.value)} autoComplete="new-password"/>
        </>}

        {error && <div role="alert" className="login-alerta error">{error}</div>}
        {aviso && <div role="status" className="login-alerta ok">{aviso}</div>}

        <div className="login-acciones">
          <button type="button" className="login-btn google" onClick={conGoogle} disabled={!!ocupado}>
            {ocupado === "google" ? <span className="login-giro" style={{ borderColor: "#cbd5e1", borderTopColor: "#7c3aed" }}/> : <IconoGoogle/>}
            Continuar con Google
          </button>
          <button type="submit" className="login-btn primario" disabled={!!ocupado}>
            {ocupado === "correo" && <span className="login-giro"/>}
            {ocupado === "correo" ? "Un momento…" : registro ? "Crear cuenta" : "Entrar"}
          </button>
        </div>

        <p className="login-cambio">
          {registro ? <>¿Ya tienes cuenta? <button type="button" className="login-enlace" onClick={() => cambiar("entrar")}>Inicia sesión</button></>
                    : <>¿No tienes cuenta? <button type="button" className="login-enlace" onClick={() => cambiar("registro")}>Créala aquí</button></>}
        </p>
        <p className="login-nota">Las cuentas nuevas quedan pendientes hasta que un administrador las aprueba.</p>
      </form>
    </main>
  </div>;
}
