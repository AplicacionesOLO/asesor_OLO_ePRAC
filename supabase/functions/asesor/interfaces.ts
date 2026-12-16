// Herramienta validar_interfaz del Asesor de cambios: con la especificación de
// una interfaz (interfaces_spec, que sale de los Excel de ePRAC) y la estructura
// REAL de su tabla en PROD y en QA, dice ANTES de enviar qué fallaría.
//  · Sin registro: la especificación, los campos obligatorios y los riesgos de
//    estructura ya detectados (tamaños, tipos, NOT NULL, QA ≠ PROD).
//  · Con un registro de prueba (JSON con los nombres de la tabla o los del
//    JSON de la interfaz, o líneas CAMPO=valor): lo valida columna por columna
//    contra cada base, con el error que daría SQL Server o eFlow.
// deno-lint-ignore-file no-explicit-any

type Col = { t: string; n?: boolean };
type Base = { instancia: string; instancia_nombre: string; base: string; tabla: string | null; columnas: Record<string, Col> | null; error?: string };

const norm = (s: unknown) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();

function tipoSql(t: string) {
  const m = String(t || "").toLowerCase().match(/^([a-z0-9]+)(?:\((max|\d+)(?:\s*,\s*(\d+))?\))?/);
  if (!m) return { fam: "otro", largo: null as number | null, prec: null as number | null, esc: null as number | null };
  const b = m[1];
  const fam = /char|text|xml|sysname/.test(b) ? "texto" : /^(int|bigint|smallint|tinyint|integer|bit)$/.test(b) ? b
    : /decimal|numeric|float|real|money/.test(b) ? "decimal" : /date|time/.test(b) ? "fecha" : "otro";
  return { fam, largo: fam === "texto" && m[2] && m[2] !== "max" ? +m[2] : null, prec: fam === "decimal" && m[2] ? +m[2] : null, esc: m[3] ? +m[3] : 0 };
}
const RANGO: Record<string, [bigint, bigint]> = { tinyint: [0n, 255n], smallint: [-32768n, 32767n], int: [-2147483648n, 2147483647n], integer: [-2147483648n, 2147483647n], bigint: [-(2n ** 63n), 2n ** 63n - 1n], bit: [0n, 1n] };

// Registro(s) de prueba: JSON (objeto o lista) o líneas «CAMPO = valor» / «CAMPO: valor»
function leerRegistros(txt: string): Record<string, unknown>[] {
  const t = String(txt || "").trim();
  if (!t) return [];
  try {
    const j = JSON.parse(t);
    const lista = Array.isArray(j) ? j : j && typeof j === "object" ? (Array.isArray((j as any).lineas) ? [j] : [j]) : [];
    return lista.filter(x => x && typeof x === "object").slice(0, 50);
  } catch { /* no es JSON */ }
  const r: Record<string, unknown> = {};
  for (const l of t.split(/\r?\n|;(?=\s*[A-Za-z_][\w]*\s*[=:])/)) {
    const m = l.match(/^\s*["']?([A-Za-z_][\w.]*)["']?\s*[=:]\s*(.*?)\s*,?\s*$/);
    if (m) r[m[1]] = /^(null|nulo|vac[ií]o)$/i.test(m[2]) ? null : m[2].replace(/^["']|["']$/g, "");
  }
  return Object.keys(r).length ? [r] : [];
}

// Valores permitidos de la columna VALORES: «PEND / OK / ERROR», «AGREGA / CAMBIO», «RECERP/ RECDEV»
const permitidos = (v: string | null) => v && /^[A-Z0-9_]{1,12}(\s*\/\s*[A-Z0-9_]{1,12})+$/i.test(v.trim()) ? v.split("/").map(x => x.trim().toUpperCase()) : null;
// Valor fijo que la especificación dice que se envía: «se envia 0029», «se envia fijo el valor 2», «PEND»
function valorFijo(c: any): string | null {
  const m = String(c.valor_interfaz || "").match(/se env[ií]a\s+(?:fijo\s+)?(?:el\s+valor\s+)?([A-Z0-9_]{1,15})\b/i);
  if (m && !/^(vac[ií]o|nulo|el|la|los|codigo|numero|valor)$/i.test(m[1])) return m[1];
  if (c.requerido && c.valores && /^[A-Z0-9_]{1,10}$/.test(c.valores.trim()) && c.valor_interfaz && c.valor_interfaz.trim().toUpperCase() === c.valores.trim().toUpperCase()) return c.valores.trim();
  return null;
}

function validarContraBase(reg: Record<string, unknown>, spec: any, b: Base) {
  const errores: string[] = [], alertas: string[] = [];
  const campos: any[] = spec.campos || [];
  const porCampo = new Map(campos.map(c => [String(c.campo).toUpperCase(), c]));
  const porJson = new Map(campos.filter(c => c.json).map(c => [norm(c.json), String(c.campo).toUpperCase()]));
  const cols = Object.fromEntries(Object.entries(b.columnas || {}).map(([k, v]) => [k.toUpperCase(), v]));
  // valores del registro por nombre de columna (acepta el nombre del JSON de la interfaz)
  const val: Record<string, unknown> = {}, sinMapa: string[] = [];
  for (const [k, v] of Object.entries(reg)) {
    if (v !== null && typeof v === "object") continue;          // líneas anidadas: se validan aparte
    const K = k.toUpperCase();
    const col = cols[K] ? K : porCampo.has(K) ? K : porJson.get(norm(k)) || null;
    if (!col) { sinMapa.push(k); continue; }
    val[col] = v;
  }
  for (const k of sinMapa) errores.push(`«${k}» no es una columna de ${b.tabla} ni un campo de la especificación: si se manda tal cual, el INSERT falla («Invalid column name '${k}'»).`);
  for (const [k, v] of Object.entries(val)) if (!cols[k]) errores.push(`${k} viene en el registro pero no existe en ${b.tabla} de ${b.base}: el INSERT falla («Invalid column name '${k}'»).`);
  for (const [k, col] of Object.entries(cols)) {
    const c = porCampo.get(k), ts = tipoSql(col.t);
    const v = val[k], s = v == null ? "" : String(v);
    const autoGen = c?.auto || /^CLAVE$/.test(k);
    if (!s.trim()) {
      if (k in val || !autoGen) {
        if (col.n === false && !autoGen) errores.push(`${k} está vacío y en ${b.base} es NOT NULL: el INSERT falla («Cannot insert the value NULL into column '${k}'»)${c ? "" : " — la especificación ni siquiera lo menciona"}.`);
        else if (c?.requerido && !autoGen) alertas.push(`${k} es REQ en la especificación y viene vacío: la base lo acepta, pero eFlow dejará el registro en ERROR al procesarlo.`);
      }
      continue;
    }
    if (ts.fam === "texto" && ts.largo && s.length > ts.largo) errores.push(`${k} trae ${s.length} caracteres y en ${b.base} el máximo es ${ts.largo} (${col.t}): el INSERT falla («String or binary data would be truncated»). Valor: «${s.slice(0, 60)}${s.length > 60 ? "…" : ""}».`);
    else if (RANGO[ts.fam]) {
      if (!/^-?\d+$/.test(s.trim())) errores.push(`${k} es ${col.t} en ${b.base} y el valor «${s.slice(0, 40)}» no es un número entero: el INSERT falla («Conversion failed when converting the varchar value … to data type ${ts.fam}»).`);
      else { const n = BigInt(s.trim()), [a, z] = RANGO[ts.fam]; if (n < a || n > z) errores.push(`${k}: ${s} se sale del rango de ${col.t} en ${b.base} (desbordamiento aritmético).`); }
    } else if (ts.fam === "decimal") {
      if (!/^-?\d+([.,]\d+)?$/.test(s.trim())) errores.push(`${k} es ${col.t} en ${b.base} y «${s.slice(0, 40)}» no es un número: el INSERT falla (error de conversión).`);
      else if (ts.prec) { const [e] = s.trim().replace("-", "").split(/[.,]/); if (e.length > ts.prec - (ts.esc || 0)) errores.push(`${k}: ${s} tiene más dígitos enteros de los que admite ${col.t} en ${b.base} (desbordamiento aritmético).`); }
    } else if (ts.fam === "fecha") {
      if (isNaN(Date.parse(s.trim().replace(" ", "T"))) && !/^\d{8}$/.test(s.trim())) errores.push(`${k} es ${col.t} en ${b.base} y «${s.slice(0, 40)}» no es una fecha válida: el INSERT falla («Conversion failed when converting date and/or time»). Usa AAAA-MM-DD o AAAA-MM-DD HH:MM:SS.`);
    }
    if (c) {
      const ok = permitidos(c.valores);
      if (ok && !ok.includes(s.trim().toUpperCase())) alertas.push(`${k} = «${s}» no está entre los valores que define la especificación (${ok.join(", ")}): la base lo acepta, pero eFlow puede rechazarlo o interpretarlo mal.`);
      const fijo = valorFijo(c);
      if (fijo && s.trim().toUpperCase() !== fijo.toUpperCase()) alertas.push(`${k} = «${s}», pero la especificación dice que se envía «${fijo}» (${c.valor_interfaz || c.valores}).`);
      if (c.tamano && /CHAR/i.test(c.tipo || "") && s.length > c.tamano && !(ts.largo && s.length > ts.largo)) alertas.push(`${k} trae ${s.length} caracteres: cabe en la base (${col.t}) pero supera los ${c.tamano} de la especificación.`);
    }
  }
  return { errores, alertas };
}

export async function validarInterfaz(supa: any, a: Record<string, unknown>) {
  const q = String(a.interfaz || "").trim(), Q = q.toUpperCase().replace(/\s+/g, "");
  const { data: todas, error } = await supa.from("interfaces_spec").select("id,cliente,interfaz,tabla,tabla_bd,hoja,oculta,documento,direccion,descripcion,origen,notas,campos,ambientes,hallazgos,snapshot");
  if (error) return { error: error.message };
  if (!todas?.length) return { error: "Todavía no hay especificaciones de interfaces: carga el Excel de la guía de interfaces en Documentación oficial ePRAC." };
  const cliente = a.cliente ? String(a.cliente).toUpperCase() : null;
  const puntaje = (s: any) => {
    const nombres = [s.interfaz, s.tabla, s.tabla_bd, s.hoja].filter(Boolean).map((x: string) => x.toUpperCase().replace(/\s+/g, "").replace(/^EFLOW_/, ""));
    const QQ = Q.replace(/^EFLOW_/, "");
    let p = nombres.includes(QQ) ? 10 : nombres.some((n: string) => n.includes(QQ) || QQ.includes(n)) ? 5 : norm(`${s.hoja} ${s.descripcion}`).includes(norm(q)) ? 3 : 0;
    if (p && cliente && s.cliente === cliente) p += 2;
    if (p && !s.oculta) p += 1;
    return p;
  };
  const cand = todas.map((s: any) => ({ s, p: puntaje(s) })).filter((x: any) => x.p > 0).sort((x: any, y: any) => y.p - x.p);
  if (!cand.length) return { error: `No encontré la interfaz «${q}».`, disponibles: todas.map((s: any) => `${s.cliente || ""} ${s.interfaz} (hoja «${s.hoja}»${s.oculta ? ", oculta" : ""})`) };
  const spec = cand[0].s;
  const otras = cand.slice(1, 4).map((x: any) => `${x.s.interfaz} (hoja «${x.s.hoja}»${x.s.oculta ? ", oculta" : ""})`);
  const amb = String(a.ambiente || "ambos").toUpperCase();
  const bases: { ambiente: string; b: Base }[] = (["PROD", "QA"] as const).filter(x => amb === "AMBOS" || amb === x)
    .flatMap(x => (spec.ambientes?.[x] || []).map((b: Base) => ({ ambiente: x, b })));
  const cabecera = {
    interfaz: spec.interfaz, cliente: spec.cliente, hoja: spec.hoja, hoja_oculta: spec.oculta, documento: spec.documento, direccion: spec.direccion,
    descripcion: spec.descripcion, tabla_bd: spec.tabla_bd, instantanea_de_las_bases: spec.snapshot, otras_coincidencias: otras,
    fuente_id: `interfaz:${spec.id}`,
  };
  const registros = leerRegistros(String(a.registro ?? ""));
  if (!registros.length) {
    const campos = (spec.campos || []) as any[];
    return { ...cabecera,
      obligatorios: campos.filter(c => c.requerido).map(c => `${c.campo} ${c.tipo || ""}${c.tamano ? `(${c.tamano})` : ""}${valorFijo(c) ? ` = ${valorFijo(c)}` : c.valores ? ` · ${c.valores}` : ""}`),
      campos: campos.map(c => ({ campo: c.campo, condicion: c.condicion, tipo: c.tipo, tamano: c.tamano, valores: c.valores, se_envia: c.valor_interfaz, json: c.json, sap: c.sap ? `${c.sap.campo || ""} ${c.sap.segmento || ""} ${c.sap.longitud || ""}`.trim() : null, descripcion: c.descripcion })),
      bases: bases.map(({ ambiente, b }) => ({ ambiente, base: b.base, instancia: b.instancia_nombre, tabla: b.tabla, columnas: b.columnas ? Object.entries(b.columnas).map(([k, v]) => `${k} ${v.t}${v.n === false ? " NOT NULL" : ""}`) : null, error: b.error || null })),
      riesgos_de_estructura: (spec.hallazgos || []).filter((h: any) => amb === "AMBOS" || String(h.ambiente).includes(amb) || h.ambiente === "QA≠PROD"),
      sugerencia: "Para anticipar una prueba concreta, vuelve a llamar con «registro»: el JSON o las líneas CAMPO=valor que se van a enviar." };
  }
  // con registro(s): validación por ambiente
  const resultados = bases.map(({ ambiente, b }) => {
    if (b.error) return { ambiente, base: b.base, instancia: b.instancia_nombre, resultado: "sin_acceso", detalle: "No se pudo leer la estructura de esta base." };
    if (!b.tabla) return { ambiente, base: b.base, instancia: b.instancia_nombre, resultado: "falla", errores: [`La tabla de la interfaz no existe en ${b.base}: el envío falla ahí.`] };
    const porRegistro = registros.map((r, i) => ({ registro: i + 1, ...validarContraBase(r, spec, b) }));
    const errores = porRegistro.flatMap(x => x.errores.map(e => registros.length > 1 ? `Registro ${x.registro}: ${e}` : e));
    const alertas = porRegistro.flatMap(x => x.alertas.map(e => registros.length > 1 ? `Registro ${x.registro}: ${e}` : e));
    return { ambiente, base: b.base, instancia: b.instancia_nombre, tabla: b.tabla, resultado: errores.length ? "falla" : alertas.length ? "pasa_con_alertas" : "pasa", errores: errores.slice(0, 40), alertas: alertas.slice(0, 40) };
  });
  const r = (x: string) => resultados.filter(y => y.ambiente === x).map(y => y.resultado);
  const difiere = r("PROD").length && r("QA").length && (r("PROD").includes("falla") !== r("QA").includes("falla"));
  return { ...cabecera, registros_validados: registros.length, resultados,
    qa_vs_prod: difiere ? "ATENCIÓN: el resultado en QA y en producción NO es el mismo; una prueba exitosa en QA no garantiza producción (o al revés)." : null,
    riesgos_de_estructura: (spec.hallazgos || []).filter((h: any) => h.severidad !== "baja").slice(0, 15),
    nota: "La validación usa la estructura de la última instantánea de las bases (schema_watch) y la especificación del Excel. No incluye reglas internas de eFlow que no estén en la especificación (por ejemplo, que el artículo o el proveedor existan en el maestro)." };
}
