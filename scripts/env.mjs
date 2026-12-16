// Lectura y escritura del .env de la raíz (sin dependencias). Nunca imprime valores.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARCHIVO = path.join(RAIZ, ".env");

export function leerEnv(archivo = ARCHIVO) {
  const env = {};
  if (!fs.existsSync(archivo)) return env;
  for (const l of fs.readFileSync(archivo, "utf8").split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

/** Fija claves en un .env conservando el resto del archivo y sus comentarios. */
export function escribirEnv(valores, archivo = ARCHIVO) {
  let lineas = fs.existsSync(archivo) ? fs.readFileSync(archivo, "utf8").split(/\r?\n/) : [];
  for (const [k, v] of Object.entries(valores)) {
    const i = lineas.findIndex(l => new RegExp(`^\\s*${k}\\s*=`).test(l));
    if (i >= 0) lineas[i] = `${k}=${v}`; else lineas.push(`${k}=${v}`);
  }
  fs.writeFileSync(archivo, lineas.join("\n").replace(/\n*$/, "\n"));
}

/** Management API de Supabase con el token personal (claude_token del .env) */
export async function gestion(metodo, ruta, cuerpo) {
  const tok = leerEnv().claude_token;
  if (!tok) throw new Error("Falta claude_token (token de la Management API de Supabase) en el .env");
  const r = await fetch(`https://api.supabase.com${ruta}`, { method: metodo, headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  const t = await r.text();
  let d; try { d = JSON.parse(t); } catch { d = t; }
  if (!r.ok) throw new Error(`${metodo} ${ruta} → ${r.status}: ${typeof d === "string" ? d.slice(0, 300) : JSON.stringify(d).slice(0, 300)}`);
  return d;
}

/** SQL directo sobre la base del proyecto (Management API) */
export const sql = (ref, query) => gestion("POST", `/v1/projects/${ref}/database/query`, { query });
