// ═══════════════════════════════════════════════════════════════════════════
// worker/puente.js — PUENTE DE DATOS del Asesor de pruebas funcionales y técnicas.
// Las bases SQL Server (eFlow, eIntegra, Torre de Control) tienen IP privada: la
// nube (Edge Function del asesor) no las alcanza. Este proceso corre en un equipo
// de la red de OLO, toma de Supabase las consultas que pide el asesor
// (tabla bd_consultas), las ejecuta en SOLO LECTURA y devuelve el resultado.
//
// Seguridad (en capas):
//  · El usuario de integración solo es db_datareader: no puede escribir.
//  · Solo corre plantillas conocidas (rastrear_documento, errores_recientes) o un
//    SELECT validado: una sola sentencia, sin DML/DDL/EXEC, máximo 200 filas,
//    lectura sin bloqueos (READ UNCOMMITTED), LOCK_TIMEOUT y tiempo máximo.
//  · Solo en las instancias y bases de la lista BASES.
//  · Las credenciales salen de ../.env (worker/db_config.js); nada sale en los resultados.
//
// Uso: node worker/puente.js        (lo relanza el despachador si se cae)
//      node worker/puente.js --una   (procesa lo pendiente y termina: prueba)
// ═══════════════════════════════════════════════════════════════════════════
const fs = require('fs');
const os = require('os');
const path = require('path');
const sql = require('mssql');
const INSTANCIAS = require('./db_config.js');

const RAIZ = path.join(__dirname, '..');
const LOCK = path.join(__dirname, 'puente.lock');
const LOG = path.join(__dirname, 'puente.log');
const UNA = process.argv.includes('--una');
const MAX_FILAS = 200, MAX_CELDA = 1500, MAX_JSON = 250000, TIEMPO_MS = 25000;

const { api } = require('./comun.js');
const log = (m) => { const l = `${new Date().toISOString()} ${m}`; console.log(l); try { fs.appendFileSync(LOG, l + '\n'); } catch { /* sin log */ } };

const VE_TODOS = ['BEVAL', 'FEBECA', 'SILLACA'];
// ── Bases a las que el puente puede ir, por país, ambiente y cliente ──────────────
// rol: eflow = núcleo del WMS · eintegra = tablas de interfaz del cliente · wmh = Torre de Control
const BASES = [
  { pais: 'CR', ambiente: 'PROD', instancia: 'eflow-prod-cr', base: 'EFLOW_OLO',        rol: 'eflow',    clientes: ['EPA', 'COFERSA', 'MAYOREO'] },
  { pais: 'CR', ambiente: 'PROD', instancia: 'eflow-prod-cr', base: 'EINTEGRA_EPA',     rol: 'eintegra', clientes: ['EPA'] },
  { pais: 'CR', ambiente: 'PROD', instancia: 'eflow-prod-cr', base: 'EINTEGRA_COFERSA', rol: 'eintegra', clientes: ['COFERSA'] },
  { pais: 'CR', ambiente: 'PROD', instancia: 'eflow-prod-cr', base: 'EINTEGRA_MAYOREO', rol: 'eintegra', clientes: ['MAYOREO'] },
  { pais: 'CR', ambiente: 'PROD', instancia: 'eflow-prod-cr', base: 'EFLOW_WMH',        rol: 'wmh',      clientes: ['COFERSA', 'EPA', 'MAYOREO'] },
  { pais: 'CR', ambiente: 'PROD', instancia: 'eflow-prod-cr', base: 'EFLOW_HISTORY',    rol: 'historia', clientes: ['EPA', 'COFERSA', 'MAYOREO'] },
  { pais: 'CR', ambiente: 'QA',   instancia: 'eflow-qa-cr',   base: 'QA_SAP_EFLOW',     rol: 'eintegra', clientes: ['EPA'] },
  { pais: 'CR', ambiente: 'QA',   instancia: 'eflow-qa-cr',   base: 'QA_MAYOREO_EFLOW', rol: 'eintegra', clientes: ['MAYOREO'] },
  { pais: 'CR', ambiente: 'QA',   instancia: 'eflow-qa-cr',   base: 'EFLOW_WMH',        rol: 'wmh',      clientes: ['COFERSA', 'EPA', 'MAYOREO'] },
  // Venezuela (Beval, Febeca, Sillaca): en QA el usuario de integración no tiene acceso a los núcleos de eFlow
  { pais: 'VE', ambiente: 'PROD', instancia: 'eflow-prod-ve', base: 'EFLOW_BEVAL', rol: 'eflow', clientes: ['BEVAL'] },
  { pais: 'VE', ambiente: 'PROD', instancia: 'eflow-prod-ve', base: 'EFLOW_FEBECA', rol: 'eflow', clientes: ['FEBECA'] },
  { pais: 'VE', ambiente: 'PROD', instancia: 'eflow-prod-ve', base: 'EFLOW_SILLACA', rol: 'eflow', clientes: ['SILLACA'] },
  { pais: 'VE', ambiente: 'PROD', instancia: 'eflow-prod-ve', base: 'EINTEGRA_CONFIG_MAYOREO', rol: 'eintegra', clientes: VE_TODOS },
  { pais: 'VE', ambiente: 'PROD', instancia: 'eflow-prod-ve', base: 'WMH', rol: 'wmh', clientes: VE_TODOS },
  { pais: 'VE', ambiente: 'PROD', instancia: 'eflow-prod-ve', base: 'WMS_WAREHOUSE', rol: 'otro', clientes: VE_TODOS },
  { pais: 'VE', ambiente: 'PROD', instancia: 'eflow-prod-ve', base: 'EFLOW_HISTORY', rol: 'historia', clientes: VE_TODOS },
  { pais: 'VE', ambiente: 'QA', instancia: 'eflow-qa-ve', base: 'EINTEGRA_EPA', rol: 'eintegra', clientes: VE_TODOS },
  { pais: 'VE', ambiente: 'QA', instancia: 'eflow-qa-ve', base: 'WMH', rol: 'wmh', clientes: VE_TODOS },
  { pais: 'VE', ambiente: 'QA', instancia: 'eflow-qa-ve', base: 'WMS_WAREHOUSE', rol: 'otro', clientes: VE_TODOS },
  { pais: 'VE', ambiente: 'QA', instancia: 'eflow-qa-ve', base: 'EFLOW_HISTORY', rol: 'historia', clientes: VE_TODOS },
];
const baseDe = (instancia, base) => BASES.find(b => b.instancia === instancia && b.base.toUpperCase() === String(base).toUpperCase());

// Columnas por las que se rastrea cada tipo de documento
const CLAVES = {
  expedicion: ['IDEXPEDICION', 'IDEXPEDICIONFUCION', 'PEDIDOVENTA', 'IDPEDIDO', 'NUMEROPEDIDO', 'DOCUMENTID', 'REF1', 'REF2', 'REF3', 'NUMERODOC'],
  recepcion:  ['IDRECEPCION', 'IDORDENCOMPRA', 'NUMEROOC', 'DOCUMENTID', 'REF1', 'REF2', 'REF3', 'NUMERODOC'],
  curva:      ['IDCURVA', 'IDEXPEDICION', 'IDRECEPCION', 'NUMEROSOLICITUD', 'IDCONTENEDOR'],
  articulo:   ['IDARTICULO', 'CODIGOMASTER', 'CODIGOPARTE', 'EAN', 'CODIGOEAN'],
  proveedor:  ['IDPROVEEDOR'],
  cliente:    ['IDCLIENTE'],
};
CLAVES.cualquiera = [...new Set(Object.values(CLAVES).flat())];
// Tablas que nunca se recorren por un texto (enormes y sin relación con el rastreo)
const OMITIR = /^(AUDIT_|SYSDIAGRAMS$|.*_TEMP$|.*HIST)/i;
// Columnas que indican el resultado de la integración (se resumen aparte)
const COL_ESTADO = /^(SITUATION|STATE|TPCUSI|TPEXSI|TPEXES|TPRESI|TPREES|TRANSACTIONSTATUS|ESTADO|ESTADO_LOG|MESSAGE_TYPE)$/i;
const COL_MENSAJE = /^(OBSERVACIONESINTEGRACION|OBSERVACIONES_INTEGRACION|OBSERVACIONES|MESSAGE|MENSAJE_ERROR1|MENSAJE_ERROR2|ERROR|EXTRA_INFORMATION)$/i;

// ── Conexiones ──────────────────────────────────────────────────────────────
const pools = new Map();
async function pool(instancia, base) {
  const k = `${instancia}/${base}`;
  if (pools.has(k)) { const p = pools.get(k); if (p.connected) return p; pools.delete(k); }
  const cfg = INSTANCIAS[instancia];
  if (!cfg) throw new Error(`instancia desconocida: ${instancia}`);
  const p = new sql.ConnectionPool({ ...cfg, database: base, requestTimeout: TIEMPO_MS, pool: { max: 6, min: 0, idleTimeoutMillis: 120000 }, options: { ...cfg.options, readOnlyIntent: true, appName: 'BPA OLO - puente de datos (solo lectura)' } });
  await p.connect();
  pools.set(k, p);
  return p;
}
// Toda consulta corre sin bloquear a la operación y con tope de filas
async function leer(instancia, base, consulta, params = {}, tope = MAX_FILAS) {
  const p = await pool(instancia, base);
  const req = p.request();
  for (const [k, v] of Object.entries(params)) req.input(k, sql.NVarChar(200), v);
  const r = await req.query(`SET NOCOUNT ON; SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED; SET LOCK_TIMEOUT 5000; SET ROWCOUNT ${tope};\n${consulta}\nSET ROWCOUNT 0;`);
  return r.recordset || [];
}
const limpiar = (filas) => filas.map(f => Object.fromEntries(Object.entries(f).map(([k, v]) => [k,
  v instanceof Date ? v.toISOString().replace('T', ' ').slice(0, 19) : Buffer.isBuffer(v) ? `(binario ${v.length} bytes)` : typeof v === 'string' && v.length > MAX_CELDA ? v.slice(0, MAX_CELDA) + '…' : v])));

// Catálogo de columnas por base (para saber dónde buscar cada clave): se refresca cada hora
const catalogo = new Map();
async function columnasDe(b) {
  const k = `${b.instancia}/${b.base}`, c = catalogo.get(k);
  if (c && Date.now() - c.t < 3600000) return c.tablas;
  // el catálogo no lleva tope de filas (una base puede tener miles de columnas)
  const todas = await leer(b.instancia, b.base, `SELECT c.TABLE_SCHEMA s, c.TABLE_NAME t, c.COLUMN_NAME c, c.DATA_TYPE d, c.CHARACTER_MAXIMUM_LENGTH l
    FROM INFORMATION_SCHEMA.COLUMNS c JOIN INFORMATION_SCHEMA.TABLES x ON x.TABLE_SCHEMA = c.TABLE_SCHEMA AND x.TABLE_NAME = c.TABLE_NAME AND x.TABLE_TYPE = 'BASE TABLE'
    ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION`.replace(/\s+/g, ' '), {}, 0);
  const tablas = {};
  for (const f of todas) (tablas[`${f.s}.${f.t}`] ||= []).push({ c: f.c, d: f.d, l: f.l });
  catalogo.set(k, { t: Date.now(), tablas });
  return tablas;
}
// ejecuta tareas con un máximo de N a la vez (cada base abre hasta 6 conexiones)
async function enParalelo(items, n, f) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await f(items[k], k); } }));
  return out;
}
const q = (n) => `[${String(n).replace(/]/g, ']]')}]`;
// columna de orden (la más reciente primero)
const ordenDe = (cols) => (cols.find(x => /^(FECHAGENERACIONERP|FECHA_INTEGRACION|FECHACREACION|TRANSACTIONDATE|FECHA_ERROR|EXECUTION_TIME|FECHA|CLAVE|ID|IDREGISTRO)$/i.test(x.c)) || {}).c;

// ── Plantillas ──────────────────────────────────────────────────────────────
// rastrear_documento: dónde está un documento (expedición, recepción, curva…) en cada base del ambiente
async function rastrearDocumento(p) {
  const doc = String(p.documento || '').trim();
  if (!doc || doc.length > 60) throw new Error('falta el número de documento (o es demasiado largo)');
  const tipo = CLAVES[p.tipo] ? p.tipo : 'cualquiera', claves = new Set(CLAVES[tipo]);
  const ambiente = String(p.ambiente || 'ambos').toUpperCase(), cliente = p.cliente ? String(p.cliente).toUpperCase() : null, pais = String(p.pais || 'CR').toUpperCase();   // Costa Rica si no se indica
  const bases = BASES.filter(b => b.pais === pais && (ambiente === 'AMBOS' || b.ambiente === ambiente) && (!cliente || b.clientes.includes(cliente)) && (p.incluir_historia || b.rol !== 'historia'));
  const out = await enParalelo(bases, bases.length, async (b) => {
    const r = { ambiente: b.ambiente, instancia: b.instancia, base: b.base, rol: b.rol, encontrado_en: [], buscado_en: 0 };
    try {
      const tablas = Object.entries(await columnasDe(b)).map(([t, cols]) => ({ t, cols,
        donde: OMITIR.test(t.split('.')[1]) ? [] : cols.filter(x => claves.has(x.c.toUpperCase()) && /char|text/i.test(x.d) && (x.l == null || x.l === -1 || x.l >= Math.min(doc.length, 4))) }))
        .filter(x => x.donde.length);
      r.buscado_en = tablas.length;
      const hallados = await enParalelo(tablas, 5, async ({ t, cols, donde }) => {
        const [s, n] = t.split('.'), o = ordenDe(cols);
        const sel = cols.filter(x => !/^(image|varbinary|binary|timestamp|geography|geometry)$/i.test(x.d))
          .map(x => /^xml$/i.test(x.d) ? `LEFT(CAST(${q(x.c)} AS NVARCHAR(MAX)), ${MAX_CELDA}) AS ${q(x.c)}` : q(x.c)).join(', ');
        const filas = await leer(b.instancia, b.base, `SELECT TOP 20 ${sel} FROM ${q(s)}.${q(n)} WITH (NOLOCK) WHERE ${donde.map(x => `${q(x.c)} = @doc`).join(' OR ')}${o ? ` ORDER BY ${q(o)} DESC` : ''} OPTION (MAXDOP 1)`, { doc });
        if (!filas.length) return null;
        const estados = {}, mensajes = new Set();
        for (const f of filas) for (const [k, v] of Object.entries(f)) {
          if (COL_ESTADO.test(k) && v != null && v !== '') (estados[k] ||= {})[v] = ((estados[k] || {})[v] || 0) + 1;
          if (COL_MENSAJE.test(k) && v) mensajes.add(String(v).slice(0, 400));
        }
        return { tabla: t, coincide_por: donde.map(x => x.c), filas: filas.length, estados, mensajes: [...mensajes].slice(0, 8), muestra: limpiar(filas.slice(0, 5)) };
      });
      r.encontrado_en = hallados.filter(Boolean);
    } catch (e) { r.error = e.message.slice(0, 300); }
    return r;
  });
  return { documento: doc, tipo, ambiente, cliente, bases: out };
}

// errores_recientes: lo que falló en las últimas horas (o alrededor de una fecha) en eFlow y en las interfaces
async function erroresRecientes(p) {
  const horas = Math.min(Math.max(Number(p.horas) || 24, 1), 24 * 14);
  const hasta = p.hasta && !isNaN(Date.parse(p.hasta)) ? new Date(p.hasta) : new Date();
  const desde = new Date(hasta.getTime() - horas * 3600000), texto = p.texto ? String(p.texto).slice(0, 60) : null;
  const ambiente = String(p.ambiente || 'ambos').toUpperCase(), cliente = p.cliente ? String(p.cliente).toUpperCase() : null, pais = String(p.pais || 'CR').toUpperCase();   // Costa Rica si no se indica
  const bases = BASES.filter(b => b.pais === pais && (ambiente === 'AMBOS' || b.ambiente === ambiente) && (!cliente || b.clientes.includes(cliente)) && b.rol !== 'historia');
  const prm = { desde: desde.toISOString().slice(0, 19), hasta: hasta.toISOString().slice(0, 19), ...(texto ? { txt: `%${texto}%` } : {}) };
  const out = await enParalelo(bases, bases.length, async (b) => {
    const r = { ambiente: b.ambiente, base: b.base, rol: b.rol, fuentes: [] };
    try {
      const tablas = Object.entries(await columnasDe(b));
      const fuentes = await enParalelo(tablas, 5, async ([t, cols]) => {
        const [s, n] = t.split('.'); if (OMITIR.test(n)) return null;
        const C = new Set(cols.map(x => x.c.toUpperCase()));
        const fecha = ['FECHAGENERACIONERP', 'FECHA_INTEGRACION', 'TRANSACTIONDATE', 'FECHA_ERROR', 'EXECUTION_TIME', 'FECHA'].find(x => C.has(x));
        let filtro = null;
        if (/^(MONITOR_ERROR|AUTOMATION_ERROR)$/i.test(n)) filtro = '1=1';
        else if (C.has('STATE')) filtro = `${q('STATE')} = 'ERROR'`;
        else if (C.has('TRANSACTIONSTATUS')) filtro = `${q('TRANSACTIONSTATUS')} NOT IN ('OK','SUCCESS','PROCESADO')`;
        else if (C.has('MESSAGE_TYPE')) filtro = `${q('MESSAGE_TYPE')} IN ('ERROR','E','WARN')`;
        else if (C.has('TPCUSI') && C.has('OBSERVACIONES_INTEGRACION')) filtro = `${q('OBSERVACIONES_INTEGRACION')} IS NOT NULL AND ${q('OBSERVACIONES_INTEGRACION')} <> ''`;
        if (!filtro || !fecha) return null;
        const msj = cols.filter(x => COL_MENSAJE.test(x.c) && /char|text/i.test(x.d)).map(x => x.c);
        const txt = texto && msj.length ? ` AND (${msj.map(c => `${q(c)} LIKE @txt`).join(' OR ')})` : '';
        const sel = cols.filter(x => !/^(xml|image|varbinary|binary|timestamp)$/i.test(x.d) && !(/^nvarchar|^varchar|^text|^ntext/i.test(x.d) && (x.l === -1 || x.l > 4000) && !COL_MENSAJE.test(x.c))).map(x => q(x.c)).join(', ');
        const filas = await leer(b.instancia, b.base, `SELECT TOP 15 ${sel} FROM ${q(s)}.${q(n)} WITH (NOLOCK) WHERE ${q(fecha)} BETWEEN @desde AND @hasta AND ${filtro}${txt} ORDER BY ${q(fecha)} DESC OPTION (MAXDOP 1)`, prm);
        return filas.length ? { tabla: t, filas: filas.length, muestra: limpiar(filas) } : null;
      });
      r.fuentes = fuentes.filter(Boolean);
    } catch (e) { r.error = e.message.slice(0, 300); }
    return r;
  });
  return { desde: prm.desde, hasta: prm.hasta, texto, bases: out };
}

// consulta_sql: un SELECT escrito por el asesor, validado
const PROHIBIDO = /\b(INSERT|UPDATE|DELETE|MERGE|EXEC|EXECUTE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|DENY|INTO|OPENROWSET|OPENQUERY|OPENDATASOURCE|OPENXML|BULK|SHUTDOWN|DBCC|BACKUP|RESTORE|WAITFOR|KILL|RECONFIGURE|USE|DECLARE|SET|SP_\w+|XP_\w+|DBO\.SP_\w+)\b/i;
function validarSelect(texto) {
  let s = String(texto || '').replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').trim().replace(/;\s*$/, '');
  if (!s) throw new Error('consulta vacía');
  if (s.length > 4000) throw new Error('consulta demasiado larga');
  if (!/^(SELECT|WITH)\b/i.test(s)) throw new Error('solo se permiten consultas SELECT');
  // se quitan los literales para validar las palabras clave (un texto puede contener «delete» sin problema)
  const sinTextos = s.replace(/'(?:[^']|'')*'/g, "''");
  if (sinTextos.includes(';')) throw new Error('solo se permite una sentencia');
  const m = sinTextos.match(PROHIBIDO);
  if (m) throw new Error(`palabra no permitida en una consulta de solo lectura: ${m[1] || m[0]}`);
  if (/\b\w+\s*\.\s*\w+\s*\.\s*\w+\s*\.\s*\w+/.test(sinTextos) || /\[[^\]]+\]\s*\.\s*\[[^\]]+\]\s*\.\s*\[[^\]]+\]\s*\.\s*\[/.test(sinTextos)) throw new Error('no se permiten consultas a otros servidores');
  return s;
}
async function consultaSql(p) {
  const b = baseDe(p.instancia, p.base);
  if (!b) throw new Error(`base no permitida: ${p.instancia}/${p.base}. Permitidas: ${BASES.map(x => `${x.instancia}/${x.base}`).join(', ')}`);
  const s = validarSelect(p.sql);
  const t0 = Date.now();
  const filas = await leer(b.instancia, b.base, s);
  return { ambiente: b.ambiente, base: b.base, filas: filas.length, tope: filas.length >= MAX_FILAS ? `se muestran las primeras ${MAX_FILAS}` : null, ms: Date.now() - t0, datos: limpiar(filas) };
}

const PLANTILLAS = { rastrear_documento: rastrearDocumento, errores_recientes: erroresRecientes, consulta_sql: consultaSql,
  bases: async () => ({ bases: BASES.map(({ pais, ambiente, instancia, base, rol, clientes }) => ({ pais, ambiente, instancia, base, rol, clientes })) }) };

// ── Ciclo: toma pendientes, ejecuta, devuelve ───────────────────────────────
async function atender(c) {
  // se reclama la consulta (si otro puente la tomó, no se repite)
  const tomada = await api('PATCH', `bd_consultas?id=eq.${c.id}&estado=eq.pendiente`, { estado: 'ejecutando', iniciada_at: new Date().toISOString(), equipo: os.hostname() });
  if (!tomada?.length) return;
  const t0 = Date.now();
  try {
    const f = PLANTILLAS[c.plantilla];
    if (!f) throw new Error(`plantilla desconocida: ${c.plantilla}`);
    let resultado = await f(c.parametros || {});
    let txt = JSON.stringify(resultado);
    if (txt.length > MAX_JSON) { resultado = { recortado: true, aviso: 'El resultado era muy grande y se recortó: afina la consulta.', parcial: txt.slice(0, MAX_JSON) }; }
    await api('PATCH', `bd_consultas?id=eq.${c.id}`, { estado: 'listo', resultado, duracion_ms: Date.now() - t0, terminada_at: new Date().toISOString() }, 'return=minimal');
    log(`#${c.id} ${c.plantilla}: listo en ${Date.now() - t0} ms`);
  } catch (e) {
    await api('PATCH', `bd_consultas?id=eq.${c.id}`, { estado: 'error', error: String(e.message || e).slice(0, 800), duracion_ms: Date.now() - t0, terminada_at: new Date().toISOString() }, 'return=minimal');
    log(`#${c.id} ${c.plantilla}: error ${e.message}`);
  }
}
let ultimoLatido = 0;
async function latido() {
  if (Date.now() - ultimoLatido < 20000) return;
  ultimoLatido = Date.now();
  await api('PATCH', 'jobs?id=eq.puente_bd', { ultima_revision: new Date().toISOString(), equipo: os.hostname() }, 'return=minimal');
}
async function ciclo() {
  await latido();
  const pend = await api('GET', 'bd_consultas?select=id,plantilla,parametros&estado=eq.pendiente&order=id&limit=4');
  await Promise.all(pend.map(atender));
  // las que nadie atendió en 2 minutos (puente caído en medio) quedan vencidas
  if (Math.random() < 0.05) await api('PATCH', `bd_consultas?estado=in.(pendiente,ejecutando)&created_at=lt.${new Date(Date.now() - 120000).toISOString()}`, { estado: 'vencida' }, 'return=minimal');
  return pend.length;
}

(async () => {
  // una sola instancia por equipo
  if (fs.existsSync(LOCK)) {
    const pid = Number(fs.readFileSync(LOCK, 'utf8'));
    try { process.kill(pid, 0); if (!UNA) { console.log(`el puente ya corre (pid ${pid})`); return; } } catch { /* el proceso ya no existe */ }
  }
  if (!UNA) fs.writeFileSync(LOCK, String(process.pid));
  const salir = () => { try { if (Number(fs.readFileSync(LOCK, 'utf8')) === process.pid) fs.unlinkSync(LOCK); } catch { /* nada */ } process.exit(0); };
  process.on('SIGINT', salir); process.on('SIGTERM', salir);
  log(`puente iniciado en ${os.hostname()} (pid ${process.pid})${UNA ? ' · una pasada' : ''}`);
  let errores = 0;
  for (;;) {
    try { const n = await ciclo(); errores = 0; if (UNA) break; await new Promise(r => setTimeout(r, n ? 300 : 1500)); }
    catch (e) { errores++; log(`ciclo: ${e.message}`); if (UNA) break; await new Promise(r => setTimeout(r, Math.min(60000, 2000 * errores))); }
  }
  for (const p of pools.values()) await p.close().catch(() => {});
  salir();
})();
