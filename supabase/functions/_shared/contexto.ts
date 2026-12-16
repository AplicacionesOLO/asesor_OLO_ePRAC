// Contexto común de las Edge Functions: quién llama, si está activo y qué
// permisos tiene. Las funciones escriben con la clave de servicio DESPUÉS de
// verificar el permiso (tiene_permiso, la misma regla que usa RLS).
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "./cors.ts";

export const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICIO = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

export const admin: SupabaseClient = createClient(SUPABASE_URL, SERVICIO, { auth: { persistSession: false } });

export type Usuario = { id: string; email: string; nombre: string | null; rol: string | null; permisos: Set<string> };

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

export class ErrorHttp extends Error { constructor(public status: number, msg: string) { super(msg); } }

/** Usuario de la petición (JWT) con sus permisos. Lanza ErrorHttp 401/403. */
export async function usuarioDe(req: Request): Promise<Usuario> {
  const cliente = createClient(SUPABASE_URL, ANON, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } }, auth: { persistSession: false } });
  const { data } = await cliente.auth.getUser();
  if (!data?.user) throw new ErrorHttp(401, "Inicia sesión.");
  const { data: p } = await admin.from("profiles").select("id,email,nombre,rol,estado").eq("id", data.user.id).maybeSingle();
  if (!p || p.estado !== "activo") throw new ErrorHttp(403, "Tu cuenta no está activa: un administrador debe aprobarla.");
  const { data: perms } = await cliente.rpc("mis_permisos");
  return { id: p.id, email: p.email, nombre: p.nombre, rol: p.rol, permisos: new Set((perms ?? []) as string[]) };
}

export function exigir(u: Usuario, ...alguno: string[]) {
  if (!alguno.some(p => u.permisos.has(p))) throw new ErrorHttp(403, `No tienes permiso para esto (${alguno.join(" o ")}).`);
}

export const nombreDe = (u: Usuario) => u.nombre || u.email;
