// worker/comun.js — lo común de los procesos del equipo (despachador, puente,
// ingesta): lee ../.env y habla con Supabase del Asesor OLO ePRAC con la clave
// de servicio. Nunca escribe en el BPA: al BPA se llega solo por su API.
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const env = {};
fs.readFileSync(path.join(RAIZ, '.env'), 'utf8').split('\n').forEach(l => {
  const m = l.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m && !l.trim().startsWith('#')) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
});
if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('Falta SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY del proyecto del asesor en .env (ver scripts/crear_proyecto.mjs).');
if (/hfmvxqtfqujummlpzeme/.test(env.SUPABASE_URL)) throw new Error('SUPABASE_URL apunta al BPA: el worker del asesor debe usar su propio proyecto.');

const H = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };

/** REST de Supabase (PostgREST) con la clave de servicio */
async function api(metodo, ruta, cuerpo, prefer = 'return=representation') {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${ruta}`, { method: metodo, headers: { ...H, Prefer: prefer }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  if (!r.ok) throw new Error(`Supabase ${metodo} ${ruta.split('?')[0]}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  if (r.status === 204 || prefer === 'return=minimal') return null;
  const texto = await r.text();               // PostgREST puede responder sin cuerpo (p. ej. upsert con resolution=…)
  return texto ? JSON.parse(texto) : null;
}

/** API de conocimiento del BPA (solo lectura) */
async function bpa(accion, args = {}) {
  const r = await fetch(env.BPA_API_URL, { method: 'POST', headers: { 'x-api-key': env.BPA_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ accion, ...args }) });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`API del BPA (${accion}): ${r.status} ${b.error || ''}`);
  return b;
}

/** Descarga un objeto de un bucket privado */
async function descargar(bucket, ruta) {
  const r = await fetch(`${env.SUPABASE_URL}/storage/v1/object/${bucket}/${ruta.split('/').map(encodeURIComponent).join('/')}`, { headers: H });
  if (!r.ok) throw new Error(`no se pudo descargar (${r.status})`);
  return Buffer.from(await r.arrayBuffer());
}

module.exports = { RAIZ, env, H, api, bpa, descargar };
