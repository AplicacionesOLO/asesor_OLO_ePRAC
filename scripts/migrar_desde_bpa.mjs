// ═══════════════════════════════════════════════════════════════════════════
// Copia al proyecto del asesor lo que es NATIVO de él y hoy vive en el BPA:
//   solicitudes_cambio, eprac_cargas (+ archivos del bucket eprac-docs),
//   interfaces_spec, asesor_abstracto (+ bucket asesor-abstracto), asesor_consultas,
//   y de asesor_docs los tipos propios del asesor (solicitud, desarrollo, estandar,
//   interfaz, planilla, consulta, abstracto).
// Los administradores activos del BPA quedan como invitaciones con rol admin.
// Lee del BPA con BPA_SUPABASE_URL / BPA_SERVICE_ROLE_KEY: SOLO LECTURA, no cambia nada allá.
// Idempotente (upsert por id). Uso: node scripts/migrar_desde_bpa.mjs [--sin-archivos]
// ═══════════════════════════════════════════════════════════════════════════
import { leerEnv, sql } from "./env.mjs";

const env = leerEnv();
for (const k of ["BPA_SUPABASE_URL", "BPA_SERVICE_ROLE_KEY", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_PROJECT_REF"])
  if (!env[k]) throw new Error(`Falta ${k} en el .env (corre primero scripts/crear_proyecto.mjs)`);
if (env.SUPABASE_URL === env.BPA_SUPABASE_URL) throw new Error("SUPABASE_URL es el BPA: el destino debe ser el proyecto del asesor.");

const ORIGEN = { url: env.BPA_SUPABASE_URL, key: env.BPA_SERVICE_ROLE_KEY };
const DESTINO = { url: env.SUPABASE_URL, key: env.SUPABASE_SERVICE_ROLE_KEY };
const H = p => ({ apikey: p.key, Authorization: `Bearer ${p.key}`, "Content-Type": "application/json" });
const sinArchivos = process.argv.includes("--sin-archivos");

async function leer(tabla, filtro = "") {
  const filas = [];
  for (let desde = 0; ; desde += 500) {
    const r = await fetch(`${ORIGEN.url}/rest/v1/${tabla}?select=*${filtro}&order=id&offset=${desde}&limit=500`, { headers: H(ORIGEN) });
    if (!r.ok) throw new Error(`Leer ${tabla} del BPA: ${r.status} ${(await r.text()).slice(0, 200)}`);
    const d = await r.json(); filas.push(...d); if (d.length < 500) return filas;
  }
}
// columnas del destino, para no enviar columnas que el proyecto nuevo no tiene
const columnas = {};
async function columnasDe(tabla) {
  if (!columnas[tabla]) columnas[tabla] = new Set((await sql(env.SUPABASE_PROJECT_REF,
    `select column_name from information_schema.columns where table_schema='public' and table_name='${tabla}' and is_generated='NEVER'`)).map(c => c.column_name));
  return columnas[tabla];
}
// columnas con ids de usuario del BPA: en el proyecto nuevo esos usuarios no existen → null (se conserva el nombre)
const USUARIO = new Set(["user_id", "created_by", "subido_por", "creada_por", "updated_by"]);
async function escribir(tabla, filas, transformar = f => f) {
  const cols = await columnasDe(tabla);
  const limpias = filas.map(transformar).map(f => Object.fromEntries(Object.entries(f).filter(([k]) => cols.has(k)).map(([k, v]) => [k, USUARIO.has(k) ? null : v])));
  for (let i = 0; i < limpias.length; i += 200) {
    const r = await fetch(`${DESTINO.url}/rest/v1/${tabla}?on_conflict=id`, { method: "POST", headers: { ...H(DESTINO), Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(limpias.slice(i, i + 200)) });
    if (!r.ok) throw new Error(`Escribir ${tabla}: ${r.status} ${(await r.text()).slice(0, 300)}`);
  }
  console.log(`  ${tabla}: ${limpias.length}`);
}
async function copiarArchivos(bucket, rutas) {
  let ok = 0, ya = 0;
  for (const ruta of rutas.filter(Boolean)) {
    const enc = ruta.split("/").map(encodeURIComponent).join("/");
    const existe = await fetch(`${DESTINO.url}/storage/v1/object/info/${bucket}/${enc}`, { headers: H(DESTINO) });
    if (existe.ok) { ya++; continue; }
    const r = await fetch(`${ORIGEN.url}/storage/v1/object/${bucket}/${enc}`, { headers: H(ORIGEN) });
    if (!r.ok) { console.warn(`    ⚠ ${bucket}/${ruta}: no está en el BPA (${r.status})`); continue; }
    const up = await fetch(`${DESTINO.url}/storage/v1/object/${bucket}/${enc}`, { method: "POST",
      headers: { apikey: DESTINO.key, Authorization: `Bearer ${DESTINO.key}`, "Content-Type": r.headers.get("content-type") || "application/octet-stream", "x-upsert": "true" }, body: Buffer.from(await r.arrayBuffer()) });
    if (!up.ok) throw new Error(`Subir ${bucket}/${ruta}: ${up.status} ${(await up.text()).slice(0, 200)}`);
    ok++;
  }
  console.log(`  archivos ${bucket}: ${ok} copiados, ${ya} ya estaban`);
}

console.log("Copiando del BPA (solo lectura) al proyecto del asesor…");
const perfiles = await (await fetch(`${ORIGEN.url}/rest/v1/profiles?select=id,email,nombre,role,status`, { headers: H(ORIGEN) })).json();
const nombreBpa = new Map((Array.isArray(perfiles) ? perfiles : []).map(p => [p.id, p.nombre || p.email]));
await escribir("solicitudes_cambio", await leer("solicitudes_cambio"));
await escribir("interfaces_spec", await leer("interfaces_spec"));
const cargas = await leer("eprac_cargas");
await escribir("eprac_cargas", cargas);
const abstracto = await leer("asesor_abstracto");
await escribir("asesor_abstracto", abstracto);
await escribir("asesor_consultas", await leer("asesor_consultas"), f => ({ ...f, modo: f.modo || "cambios", usuario: f.usuario || nombreBpa.get(f.user_id) || null }));
await escribir("asesor_docs", await leer("asesor_docs", "&tipo=in.(solicitud,desarrollo,estandar,interfaz,planilla,consulta,abstracto)"));
// la secuencia de asesor_consultas sigue después del último id copiado
await sql(env.SUPABASE_PROJECT_REF, "select setval(pg_get_serial_sequence('public.asesor_consultas','id'), greatest((select max(id) from public.asesor_consultas), 1))");

if (!sinArchivos) {
  await copiarArchivos("eprac-docs", cargas.map(c => c.path));
  await copiarArchivos("asesor-abstracto", abstracto.map(a => a.archivo_path));
}

// administradores del BPA → invitaciones (entran activos como admin al crear su cuenta)
const r = { ok: Array.isArray(perfiles), status: 0 };
const admins = r.ok ? perfiles.filter(p => p.role === "admin").filter(p => p.email && (p.status ?? "active") !== "disabled") : [];
if (!r.ok) console.warn(`  ⚠ no se leyeron los perfiles del BPA (${r.status}): crea las invitaciones a mano`);
if (admins.length) {
  const inv = await fetch(`${DESTINO.url}/rest/v1/invitaciones?on_conflict=email`, { method: "POST", headers: { ...H(DESTINO), Prefer: "resolution=ignore-duplicates,return=minimal" },
    body: JSON.stringify(admins.map(a => ({ email: a.email.toLowerCase(), rol: "admin", nota: "Administrador del BPA (migración)" }))) });
  if (!inv.ok) throw new Error(`Invitaciones: ${inv.status} ${(await inv.text()).slice(0, 200)}`);
}
console.log(`  invitaciones de administradores: ${admins.length}`);
console.log("Migración terminada. En el BPA no se cambió nada.");
