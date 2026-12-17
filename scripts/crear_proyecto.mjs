// ═══════════════════════════════════════════════════════════════════════════
// Crea y configura el proyecto Supabase del Asesor OLO ePRAC, de punta a punta.
// Idempotente: cada paso revisa si ya está hecho, así que se puede volver a correr.
//
//   node scripts/crear_proyecto.mjs [--site https://asesor-olo-eprac.onrender.com] [--solo funciones|migraciones|secretos|auth]
//
// 1. Crea el proyecto «Asesor_OLO_ePRAC» en la organización (si SUPABASE_PROJECT_REF está vacío)
//    y guarda ref, URL, llaves y contraseña de la base en .env y web/.env
// 2. Aplica supabase/migrations/*.sql en orden
// 3. Secretos de las Edge Functions: OPENAI_API_KEY (del openIA del .env), BPA_API_URL,
//    BPA_API_KEY, ASESOR_API_KEY
// 4. Auth: correo + contraseña, sin confirmación por correo, site_url
// 5. Despliega las Edge Functions
// ═══════════════════════════════════════════════════════════════════════════
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { RAIZ, leerEnv, escribirEnv, gestion, sql } from "./env.mjs";

const ORG = "wnqxvgexcftculzbgiqp";            // AplicacionesOLO (la misma del BPA)
const NOMBRE = "Asesor_OLO_ePRAC";
const REGION = "us-east-2";
const arg = n => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : null; };
const solo = arg("solo");
const paso = p => !solo || solo === p;
const esperar = ms => new Promise(r => setTimeout(r, ms));

let env = leerEnv();
let ref = env.SUPABASE_PROJECT_REF;

// 1 ── proyecto
if (!ref) {
  if (solo) throw new Error("No hay SUPABASE_PROJECT_REF en el .env: corre el script sin --solo primero.");
  const existentes = await gestion("GET", "/v1/projects");
  const ya = existentes.find(p => p.name === NOMBRE);
  if (ya) { ref = ya.id; console.log(`El proyecto ${NOMBRE} ya existía: ${ref}`); }
  else {
    const pass = crypto.randomBytes(24).toString("base64url");
    escribirEnv({ SUPABASE_DB_PASS: pass });     // primero se guarda la contraseña, por si algo falla después
    const p = await gestion("POST", "/v1/projects", { name: NOMBRE, organization_id: ORG, region: REGION, db_pass: pass });
    ref = p.id; console.log(`Proyecto creado: ${ref} (${REGION})`);
  }
  escribirEnv({ SUPABASE_PROJECT_REF: ref, SUPABASE_URL: `https://${ref}.supabase.co` });
}
process.stdout.write("Esperando a que el proyecto esté listo");
for (let i = 0; ; i++) {
  const p = await gestion("GET", `/v1/projects/${ref}`);
  if (p.status === "ACTIVE_HEALTHY") break;
  if (i > 90) throw new Error(`El proyecto sigue en estado ${p.status} después de 15 minutos.`);
  process.stdout.write("."); await esperar(10000);
}
console.log(" listo.");

const llaves = await gestion("GET", `/v1/projects/${ref}/api-keys`);
const anon = llaves.find(k => k.name === "anon")?.api_key, service = llaves.find(k => k.name === "service_role")?.api_key;
if (!anon || !service) throw new Error("No se encontraron las llaves anon / service_role del proyecto.");
escribirEnv({ SUPABASE_ANON_KEY: anon, SUPABASE_SERVICE_ROLE_KEY: service });
escribirEnv({ VITE_SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_ANON_KEY: anon }, path.join(RAIZ, "web", ".env"));
console.log("Llaves guardadas en .env y web/.env (la web solo recibe la anon).");
env = leerEnv();

// 2 ── migraciones
if (paso("migraciones")) {
  const dir = path.join(RAIZ, "supabase", "migrations");
  await sql(ref, "create table if not exists public._migraciones (archivo text primary key, aplicada_at timestamptz default now()); alter table public._migraciones enable row level security;");
  const hechas = new Set((await sql(ref, "select archivo from public._migraciones")).map(r => r.archivo));
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) {
    if (hechas.has(f)) { console.log(`  migración ${f}: ya aplicada`); continue; }
    await sql(ref, fs.readFileSync(path.join(dir, f), "utf8"));
    await sql(ref, `insert into public._migraciones (archivo) values ('${f.replace(/'/g, "''")}')`);
    console.log(`  migración ${f}: aplicada`);
  }
}

// 3 ── secretos
if (paso("secretos")) {
  const faltan = ["openIA", "BPA_API_URL", "BPA_API_KEY", "ASESOR_API_KEY"].filter(k => !env[k]);
  if (!env.SINCRONIZAR_BPA_CLAVE) { escribirEnv({ SINCRONIZAR_BPA_CLAVE: crypto.randomBytes(32).toString("base64url") }); env = leerEnv(); }
  // clave con la que el asesor se llama a sí mismo para seguir un análisis en segundo plano (y el rescate de pg_cron)
  if (!env.ASESOR_TICK_CLAVE) { escribirEnv({ ASESOR_TICK_CLAVE: crypto.randomBytes(32).toString("base64url") }); env = leerEnv(); }
  if (faltan.length) throw new Error(`Faltan en el .env: ${faltan.join(", ")}`);
  await gestion("POST", `/v1/projects/${ref}/secrets`, [
    { name: "OPENAI_API_KEY", value: env.openIA },
    { name: "BPA_API_URL", value: env.BPA_API_URL },
    { name: "BPA_API_KEY", value: env.BPA_API_KEY },
    { name: "ASESOR_API_KEY", value: env.ASESOR_API_KEY },
    { name: "SINCRONIZAR_BPA_CLAVE", value: env.SINCRONIZAR_BPA_CLAVE },
    { name: "ASESOR_TICK_CLAVE", value: env.ASESOR_TICK_CLAVE },
  ]);
  // Vault: el job nube «sincronizar_bpa» llama a la función con esta URL y clave
  const vault = (nombre, valor) => `do $$ begin
    if exists (select 1 from vault.secrets where name = '${nombre}') then
      perform vault.update_secret((select id from vault.secrets where name = '${nombre}'), '${valor.replace(/'/g, "''")}');
    else perform vault.create_secret('${valor.replace(/'/g, "''")}', '${nombre}'); end if; end $$;`;
  await sql(ref, vault("sincronizar_bpa_url", `https://${ref}.supabase.co/functions/v1/sincronizar-bpa`));
  await sql(ref, vault("sincronizar_bpa_clave", env.SINCRONIZAR_BPA_CLAVE));
  // Vault: el rescate de análisis en segundo plano (asesor_trabajos_rescate) relanza los tramos quietos
  await sql(ref, vault("asesor_tick_url", `https://${ref}.supabase.co/functions/v1/asesor`));
  await sql(ref, vault("asesor_tick_clave", env.ASESOR_TICK_CLAVE));
  await sql(ref, vault("asesor_anon_key", env.SUPABASE_ANON_KEY));
  console.log("Secretos de las funciones guardados (OPENAI_API_KEY, BPA_API_URL, BPA_API_KEY, ASESOR_API_KEY, SINCRONIZAR_BPA_CLAVE, ASESOR_TICK_CLAVE) y Vault (sincronizar_bpa y rescate del asesor).");
}

// 4 ── auth
if (paso("auth")) {
  const site = arg("site") || env.SITE_URL || "http://localhost:5173";
  await gestion("PATCH", `/v1/projects/${ref}/config/auth`, {
    site_url: site, uri_allow_list: [site, "http://localhost:5173", "http://localhost:5174"].join(","),
    external_email_enabled: true, mailer_autoconfirm: true, password_min_length: 6, disable_signup: false,
    // Google: las mismas credenciales OAuth del BPA (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET en el .env)
    ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? { external_google_enabled: true, external_google_client_id: env.GOOGLE_CLIENT_ID, external_google_secret: env.GOOGLE_CLIENT_SECRET }
      : {}),
  });
  escribirEnv({ SITE_URL: site });
  console.log(`Auth configurado: correo + contraseña${env.GOOGLE_CLIENT_ID ? " + Google" : ""}, sin confirmación por correo, site_url ${site}`);
}

// 5 ── funciones
if (paso("funciones")) {
  const dir = path.join(RAIZ, "supabase", "functions");
  const fns = fs.readdirSync(dir).filter(f => !f.startsWith("_") && fs.statSync(path.join(dir, f)).isDirectory());
  for (const fn of fns) {
    const r = spawnSync("npx", ["-y", "supabase", "functions", "deploy", fn, "--project-ref", ref, "--yes", ...(["api", "sincronizar-bpa"].includes(fn) ? ["--no-verify-jwt"] : [])],
      { cwd: RAIZ, env: { ...process.env, SUPABASE_ACCESS_TOKEN: env.claude_token }, encoding: "utf8", shell: process.platform === "win32" });
    if (r.status !== 0) throw new Error(`No se desplegó ${fn}:\n${(r.stderr || r.stdout || "").slice(-1500)}`);
    console.log(`  función ${fn}: desplegada`);
  }
}
console.log(`\nListo. Proyecto: https://supabase.com/dashboard/project/${ref}`);
