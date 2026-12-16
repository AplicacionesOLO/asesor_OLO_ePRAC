// ═══════════════════════════════════════════════════════════════════════════
// AUTH · Sesión (Supabase Auth, correo + contraseña o Google) y PERMISOS del usuario.
// Los permisos salen de la matriz roles × permisos (rpc mis_permisos): la app
// muestra u oculta según puede(), y la base vuelve a verificar todo con RLS.
// ═══════════════════════════════════════════════════════════════════════════
import { createContext, useContext, useEffect, useState, useCallback, useMemo } from "react";
import { supabase } from "../lib/supabaseClient.js";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(undefined);       // undefined = aún no se sabe
  const [perfil, setPerfil] = useState(null);
  const [permisos, setPermisos] = useState(null);          // Set, o null mientras carga
  const [error, setError] = useState(null);

  const cargar = useCallback(async (userId) => {
    if (!userId) { setPerfil(null); setPermisos(null); return; }
    const { data } = await supabase.from("profiles").select("*").eq("id", userId).maybeSingle();
    setPerfil(data || null);
    if (data?.estado !== "activo") { setPermisos(new Set()); return; }
    const { data: p } = await supabase.rpc("mis_permisos");
    setPermisos(new Set(p || []));
    supabase.rpc("registrar_acceso");
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session ?? null); cargar(data.session?.user?.id); });
    const { data: sub } = supabase.auth.onAuthStateChange((evento, s) => {
      setSession(s);
      if (evento !== "TOKEN_REFRESHED") cargar(s?.user?.id);
    });
    return () => sub.subscription.unsubscribe();
  }, [cargar]);

  const entrar = useCallback(async (email, password) => {
    setError(null);
    const { error: e } = await supabase.auth.signInWithPassword({ email, password });
    if (e) setError(traducir(e));
    return !e;
  }, []);
  const registrarse = useCallback(async (email, password, nombre) => {
    setError(null);
    const { data, error: e } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin, data: { full_name: nombre } } });
    if (e) { setError(traducir(e)); return null; }
    return data;
  }, []);
  const recuperar = useCallback(async (email) => {
    setError(null);
    const { error: e } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
    if (e) setError(traducir(e));
    return !e;
  }, []);
  const entrarConGoogle = useCallback(async () => {
    setError(null);
    // prompt=select_account: Google muestra el selector de cuenta en vez de entrar en silencio con la activa
    const { error: e } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin, queryParams: { prompt: "select_account" } },
    });
    if (e) setError(traducir(e));
  }, []);
  const salir = useCallback(() => supabase.auth.signOut(), []);
  const recargarPermisos = useCallback(() => cargar(session?.user?.id), [cargar, session]);

  const value = useMemo(() => ({
    cargando: session === undefined || (!!session && permisos === null),
    user: session?.user ?? null,
    perfil,
    activo: perfil?.estado === "activo",
    esAdmin: perfil?.rol === "admin" && perfil?.estado === "activo",
    permisos: permisos || new Set(),
    puede: (...alguno) => alguno.some(p => permisos?.has(p)),
    error, setError, entrar, entrarConGoogle, registrarse, recuperar, salir, recargarPermisos,
  }), [session, perfil, permisos, error, entrar, entrarConGoogle, registrarse, recuperar, salir, recargarPermisos]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

function traducir(e) {
  const m = e.message || "";
  if (m.includes("Invalid login credentials")) return "Correo o contraseña incorrectos.";
  if (m.includes("Email not confirmed")) return "Confirma tu correo antes de iniciar sesión: revisa tu bandeja de entrada.";
  if (m.includes("User already registered")) return "Ya existe una cuenta con este correo: inicia sesión.";
  if (m.includes("Password should be at least")) return "La contraseña es demasiado corta.";
  if (m.includes("provider is not enabled")) return "El inicio de sesión con Google aún no está activado en este proyecto.";
  if (m.includes("Unable to validate email address")) return "El correo electrónico no es válido.";
  if (m.includes("rate limit")) return "Demasiados intentos seguidos: espera un minuto.";
  return m || "Ocurrió un error inesperado.";
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth() debe usarse dentro de <AuthProvider>");
  return ctx;
}
