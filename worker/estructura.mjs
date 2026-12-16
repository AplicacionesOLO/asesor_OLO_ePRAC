// worker/estructura.mjs — estructura REAL (en vivo) de las bases de integración
// de cada cliente, en QA y producción, para cruzar las especificaciones de
// interfaces (Excel de ePRAC). Solo lee INFORMATION_SCHEMA (db_datareader).
// Devuelve la misma forma que la instantánea de schema_watch del BPA:
// { generado, instancias: { inst: { bases: { db: { esquemas: { sch: { tablas: { t: { cols: { COL: { t, n } }, pk, filas } } } } } } } } }
import { createRequire } from "module";
import { BASES_INTERFAZ } from "./interfaces.mjs";
const require = createRequire(import.meta.url);
const sql = require("mssql");
const INSTANCIAS = require("./db_config.js");

const CONSULTA = `SET NOCOUNT ON; SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;
SELECT c.TABLE_SCHEMA sch, c.TABLE_NAME tab, c.COLUMN_NAME col, c.DATA_TYPE typ, c.CHARACTER_MAXIMUM_LENGTH len,
       c.NUMERIC_PRECISION prec, c.NUMERIC_SCALE sc, c.IS_NULLABLE nul, c.ORDINAL_POSITION pos
FROM INFORMATION_SCHEMA.COLUMNS c
JOIN INFORMATION_SCHEMA.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME AND t.TABLE_TYPE = 'BASE TABLE'
ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION;
SELECT ku.TABLE_SCHEMA sch, ku.TABLE_NAME tab, ku.COLUMN_NAME col, ku.ORDINAL_POSITION ord
FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE ku ON ku.CONSTRAINT_NAME = tc.CONSTRAINT_NAME AND ku.TABLE_SCHEMA = tc.TABLE_SCHEMA
WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY' ORDER BY ku.ORDINAL_POSITION;`;

const tipo = x => x.typ + (["varchar", "nvarchar", "char", "nchar", "varbinary"].includes(x.typ) ? `(${x.len === -1 ? "max" : x.len})`
  : ["decimal", "numeric"].includes(x.typ) ? `(${x.prec},${x.sc})` : "");

async function leerBase(inst, db) {
  const cfg = INSTANCIAS[inst];
  if (!cfg?.server) return { error: `instancia ${inst} sin credenciales en .env` };
  const pool = new sql.ConnectionPool({ ...cfg, database: db, options: { ...cfg.options, readOnlyIntent: true } });
  try {
    await pool.connect();
    const r = await pool.request().query(CONSULTA);
    const esquemas = {};
    const tabla = (s, t) => ((esquemas[s] ||= { tablas: {} }).tablas[t] ||= { cols: {}, pk: [], filas: null });
    r.recordsets[0].forEach(x => { tabla(x.sch, x.tab).cols[x.col] = { t: tipo(x), n: x.nul === "YES" }; });
    r.recordsets[1].forEach(x => { if (esquemas[x.sch]?.tablas[x.tab]) esquemas[x.sch].tablas[x.tab].pk.push(x.col); });
    return { esquemas };
  } catch (e) {
    return { error: String(e.message || e).slice(0, 200) };
  } finally { await pool.close().catch(() => {}); }
}

/** Estructura en vivo de todas las bases de integración de BASES_INTERFAZ */
export async function estructuraEnVivo() {
  const pares = [...new Set(Object.values(BASES_INTERFAZ).flatMap(c => [...c.PROD, ...c.QA]).map(([i, d]) => `${i}|${d}`))].map(s => s.split("|"));
  const out = { generado: new Date().toISOString(), en_vivo: true, instancias: {} };
  await Promise.all(pares.map(async ([inst, db]) => {
    const b = await leerBase(inst, db);
    ((out.instancias[inst] ||= { bases: {} }).bases[db] = b);
  }));
  return out;
}
