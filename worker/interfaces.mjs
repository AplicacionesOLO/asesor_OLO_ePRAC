// asesor/interfaces.mjs — cruza la especificación de una interfaz (hoja de la
// «guía de modelado de interfaces» de ePRAC) con la estructura REAL de sus
// tablas en cada ambiente (estructura EN VIVO, worker/estructura.mjs) y anticipa qué fallaría
// al enviar datos: columnas que no existen, tamaños menores que lo especificado,
// obligatorios que la especificación no marca, tipos incompatibles y diferencias
// entre QA y producción.

// Bases de integración de cada cliente por ambiente: [instancia de db_config, base].
// Si la tabla no está en ninguna de estas, se busca en cualquier base de la instantánea.
export const BASES_INTERFAZ = {
  EPA:     { PROD: [["eflow-prod-cr", "EINTEGRA_EPA"]], QA: [["eflow-qa-cr", "QA_SAP_EFLOW"], ["eflow-qa-ve", "EINTEGRA_EPA"]] },
  COFERSA: { PROD: [["eflow-prod-cr", "EINTEGRA_COFERSA"]], QA: [["eflow-qa-cr", "COFERSA_EINTEGRA_CONFIG"]] },
  MAYOREO: { PROD: [["eflow-prod-cr", "EINTEGRA_MAYOREO"], ["eflow-prod-ve", "EINTEGRA_CONFIG_MAYOREO"]], QA: [["eflow-qa-cr", "QA_MAYOREO_EFLOW"], ["eflow-qa-ve", "EINTEGRA_CONFIG_MAYOREO"]] },
};
export const CLIENTES_INTERFAZ = ["EPA", "COFERSA", "MAYOREO", "FEBECA", "BEVAL", "SILLACA"];
const NOMBRE_INSTANCIA = { "eflow-prod-cr": "eFlow PROD Costa Rica", "eflow-qa-cr": "eFlow QA Costa Rica", "eflow-prod-ve": "eFlow PROD Venezuela", "eflow-qa-ve": "eFlow QA Venezuela", "softland-qa-cr": "Softland QA Costa Rica", "softland-qa-ve": "Softland QA Venezuela" };
const ambienteDe = inst => /prod/i.test(inst) ? "PROD" : "QA";

// "varchar(50)" → { fam: "texto", largo: 50 }; "nvarchar(max)" → largo null; "decimal(18,2)" → { fam: "decimal" }
export function tipoSql(t) {
  const m = String(t || "").toLowerCase().match(/^([a-z0-9]+)(?:\((max|\d+)(?:\s*,\s*\d+)?\))?/);
  if (!m) return { fam: "otro", largo: null, txt: t };
  const b = m[1];
  const fam = /char|text|xml|sysname/.test(b) ? "texto" : /^(int|bigint|smallint|tinyint|integer|bit)$/.test(b) ? "entero"
    : /decimal|numeric|float|real|money|number/.test(b) ? "decimal" : /date|time/.test(b) ? "fecha" : "otro";
  return { fam, largo: fam === "texto" && m[2] && m[2] !== "max" ? +m[2] : null, txt: t };
}
// tipo de la especificación (VARCHAR, INTEGER, DATETIME, NUMERIC…) → familia
export const familiaSpec = t => !t ? null : /CHAR|TEXT|STRING/.test(t) ? "texto" : /BIGINT|INT|ENTERO/.test(t) ? "entero"
  : /DEC|NUM|FLOAT|MONEY|REAL/.test(t) ? "decimal" : /DATE|TIME|FECHA/.test(t) ? "fecha" : "otro";

// Nombre de la tabla de integración: las de eIntegra llevan el prefijo EFLOW_
const candidatosTabla = (spec) => {
  const nombres = [spec.tabla, spec.interfaz].filter(Boolean).map(x => x.toUpperCase().replace(/\s+/g, ""));
  return [...new Set(nombres.flatMap(n => [n, n.startsWith("EFLOW_") ? n.slice(6) : `EFLOW_${n}`]))];
};

// Tablas de una base de la instantánea: nombre en mayúsculas → { esquema, nombre, cols, filas }
function tablasDe(b) {
  const out = {};
  for (const [sch, e] of Object.entries(b?.esquemas || {})) for (const [t, d] of Object.entries(e.tablas || {}))
    out[t.toUpperCase()] ||= { esquema: sch, nombre: t, cols: d.cols || {}, filas: d.filas ?? null, pk: d.pk || [] };
  return out;
}

/** Dónde está la tabla de la interfaz en cada ambiente: { PROD: [...], QA: [...] } */
export function ubicarInterfaz(snap, spec, cliente) {
  const cand = candidatosTabla(spec), out = { PROD: [], QA: [] };
  if (!snap) return out;
  const pref = BASES_INTERFAZ[cliente];
  const probar = (inst, db) => {
    const b = snap.instancias?.[inst]?.bases?.[db];
    if (!b) return null;
    if (b.error) return { instancia: inst, instancia_nombre: NOMBRE_INSTANCIA[inst] || inst, base: db, error: String(b.error).slice(0, 160) };
    const ts = tablasDe(b), t = cand.map(c => ts[c]).find(Boolean);
    return { instancia: inst, instancia_nombre: NOMBRE_INSTANCIA[inst] || inst, base: db, tabla: t ? `${t.esquema === "dbo" ? "" : t.esquema + "."}${t.nombre}` : null,
      columnas: t ? t.cols : null, filas: t?.filas ?? null };
  };
  if (pref) for (const amb of ["PROD", "QA"]) for (const [inst, db] of pref[amb]) { const r = probar(inst, db); if (r) out[amb].push(r); }
  // cliente sin bases conocidas: cualquier base que tenga la tabla
  if (!pref)
    for (const [inst, x] of Object.entries(snap.instancias || {})) for (const [db, b] of Object.entries(x.bases || {})) {
      if (b.error || out[ambienteDe(inst)].some(y => y.instancia === inst && y.base === db)) continue;
      const ts = tablasDe(b); if (cand.some(c => ts[c])) out[ambienteDe(inst)].push(probar(inst, db));
    }
  return out;
}

const COLS_CONTROL = new Set(["SITUATION", "STATE", "TPACCI", "OBSERVACIONESINTEGRACION", "FECHAGENERACIONERP", "FECHACONFIRMACIONERP", "FECHALECTURAWMS", "FECHACONFIRMACIONWMS"]);

/**
 * Compara la especificación con cada base. Devuelve una lista de hallazgos:
 * { severidad: alta|media|baja, ambiente, base, campo, tipo, detalle }.
 * «alta» = el envío falla en la base (el INSERT no pasa); «media» = pasa pero
 * puede fallar después o comportarse distinto entre ambientes; «baja» = aviso.
 */
export function compararInterfaz(spec, ambientes) {
  const H = [], porCampo = Object.fromEntries(spec.campos.map(c => [c.campo, c]));
  const add = (severidad, amb, base, campo, tipo, detalle, donde = null) => H.push({ severidad, ambiente: amb, base, campo, tipo, detalle, donde });
  for (const amb of ["PROD", "QA"]) for (const b of ambientes[amb] || []) {
    const donde = "§", lugar = `${b.base} (${b.instancia_nombre})`;
    const addB = (sev, a, base, campo, tipo, det) => add(sev, a, base, campo, tipo, det, lugar);
    if (b.error) { addB("baja", amb, b.base, null, "sin_acceso", `No se pudo leer ${donde}: no se puede anticipar qué pasa ahí.`); continue; }
    if (!b.tabla) { addB("alta", amb, b.base, null, "tabla_no_existe", `La tabla de la interfaz no existe en ${donde}: cualquier envío de esta interfaz a esa base falla.`); continue; }
    const cols = Object.fromEntries(Object.entries(b.columnas).map(([k, v]) => [k.toUpperCase(), { ...v, ...tipoSql(v.t) }]));
    const reqSinBase = [];
    for (const c of spec.campos) {
      const col = cols[c.campo];
      if (!col) { addB("alta", amb, b.base, c.campo, "columna_no_existe", `${c.campo} está en la especificación pero no existe en ${b.tabla} de ${donde}: si el ERP lo envía, el INSERT falla («Invalid column name '${c.campo}'»).`); continue; }
      const fs = familiaSpec(c.tipo);
      if (col.fam === "texto" && col.largo && c.tamano && col.largo < c.tamano)
        addB("alta", amb, b.base, c.campo, "tamano_menor", `La especificación permite ${c.tamano} caracteres en ${c.campo}, pero en ${donde} el máximo es ${col.largo} (${col.t}): un valor de más de ${col.largo} caracteres falla («String or binary data would be truncated»).`);
      if (col.fam === "texto" && col.largo && c.sap?.longitud && c.sap.longitud > col.largo)
        addB("alta", amb, b.base, c.campo, "origen_mas_largo", `El origen (SAP ${c.sap.campo || ""}${c.sap.segmento ? ` · ${c.sap.segmento}` : ""}) manda hasta ${c.sap.longitud} caracteres y en ${donde} el máximo de ${c.campo} es ${col.largo}: los valores largos no caben.`);
      if (fs && col.fam !== "otro" && fs !== col.fam && !(fs === "entero" && col.fam === "decimal"))
        addB(fs === "texto" && col.fam !== "texto" ? "alta" : "media", amb, b.base, c.campo, "tipo_distinto",
          `La especificación define ${c.campo} como ${c.tipo}${c.tamano ? `(${c.tamano})` : ""} y en ${donde} es ${col.t}${fs === "texto" && col.fam !== "texto" ? ": un valor con letras o vacío no se puede convertir y el INSERT falla" : ""}.`);
      if (col.n === false && !c.requerido && !c.auto)
        addB("alta", amb, b.base, c.campo, "obligatorio_no_documentado", `${c.campo} es obligatorio en ${donde} (NOT NULL), pero la especificación no lo marca REQ: si llega vacío, el INSERT falla («Cannot insert the value NULL into column '${c.campo}'»).`);
      if (c.requerido && col.n !== false && !COLS_CONTROL.has(c.campo)) reqSinBase.push(c.campo);
    }
    for (const [k, col] of Object.entries(cols)) if (!porCampo[k]) {
      if (col.n === false && !(/^(CLAVE|ID)$/.test(k) || k === (b.pk?.[0] || "")))
        addB("alta", amb, b.base, k, "obligatorio_fuera_de_spec", `${k} es obligatorio en ${donde} (NOT NULL) y la especificación no lo menciona: si el ERP no lo envía, el INSERT falla salvo que la columna tenga un valor por defecto.`);
    }
    const extra = Object.keys(cols).filter(k => !porCampo[k] && cols[k].n !== false);
    if (extra.length) addB("baja", amb, b.base, null, "columnas_no_documentadas", `${donde} tiene ${extra.length} columna(s) que la especificación no documenta (opcionales): ${extra.join(", ")}.`);
    if (reqSinBase.length) addB("media", amb, b.base, null, "requerido_solo_en_spec", `${reqSinBase.length} campo(s) son REQ en la especificación pero la base de ${donde} los acepta vacíos: ${reqSinBase.join(", ")}. Si llegan vacíos el INSERT pasa y el error aparece después, cuando eFlow procesa el registro (queda en ERROR).`);
  }
  // QA contra PROD: lo que pasa en QA y no en producción (o al revés)
  const prod = (ambientes.PROD || []).find(b => b.tabla), qa = (ambientes.QA || []).find(b => b.tabla);
  if (prod && qa) {
    const P = Object.fromEntries(Object.entries(prod.columnas).map(([k, v]) => [k.toUpperCase(), v])), Q = Object.fromEntries(Object.entries(qa.columnas).map(([k, v]) => [k.toUpperCase(), v]));
    for (const k of new Set([...Object.keys(P), ...Object.keys(Q)])) {
      const p = P[k], q = Q[k];
      if (!p || !q) { add(porCampo[k] ? "alta" : "media", "QA≠PROD", `${qa.base} / ${prod.base}`, k, "columna_solo_en_un_ambiente",
        `${k} existe en ${p ? `PROD (${prod.base})` : `QA (${qa.base})`} pero no en ${p ? `QA (${qa.base})` : `PROD (${prod.base})`}: una prueba que pasa en un ambiente puede fallar en el otro.`); continue; }
      if (String(p.t).toLowerCase() !== String(q.t).toLowerCase() || p.n !== q.n) {
        const tp = tipoSql(p.t), tq = tipoSql(q.t);
        const peor = tp.largo && tq.largo && tp.largo < tq.largo ? `PROD acepta menos (${tp.largo}) que QA (${tq.largo}): un valor que pasa la prueba en QA puede fallar en producción.`
          : p.n === false && q.n !== false ? "PROD lo exige (NOT NULL) y QA no: si la prueba lo deja vacío, pasa en QA y falla en producción."
          : tp.largo && tq.largo && tp.largo > tq.largo ? `QA acepta menos (${tq.largo}) que PROD (${tp.largo}): la prueba en QA puede fallar aunque en producción pasaría.` : "Los ambientes no son iguales en esta columna.";
        add(/PROD acepta menos|PROD lo exige/.test(peor) ? "alta" : "media", "QA≠PROD", `${qa.base} / ${prod.base}`, k, "diferencia_qa_prod",
          `${k}: QA ${q.t}${q.n === false ? " NOT NULL" : ""} · PROD ${p.t}${p.n === false ? " NOT NULL" : ""}. ${peor}`);
      }
    }
  }
  // el mismo hallazgo en varias bases (p. ej. PROD y QA) se junta en uno, con todas las bases
  const juntos = new Map();
  for (const h of H) {
    const k = `${h.severidad}|${h.tipo}|${h.campo}|${h.detalle}`;
    const j = juntos.get(k);
    if (j) { j.ambientes.add(h.ambiente); if (!j.bases.includes(h.base)) j.bases.push(h.base); if (h.donde && !j.lugares.includes(h.donde)) j.lugares.push(h.donde); }
    else juntos.set(k, { ...h, ambientes: new Set([h.ambiente]), bases: [h.base], lugares: h.donde ? [h.donde] : [] });
  }
  const orden = { alta: 0, media: 1, baja: 2 };
  return [...juntos.values()].map(({ ambientes, lugares, donde, base, ...h }) => ({ ...h, ambiente: [...ambientes].join(" y "), bases: h.bases,
    detalle: h.detalle.replace(/§/g, lugares.length > 1 ? lugares.slice(0, -1).join(", ") + " y " + lugares.at(-1) : lugares[0] || "") }))
    .sort((a, b) => orden[a.severidad] - orden[b.severidad] || String(a.campo).localeCompare(String(b.campo)));
}

// Texto de una interfaz para la base de conocimiento del asesor
export function textoInterfaz(s) {
  const L = [
    `Especificación de la interfaz ${s.interfaz}${s.cliente ? ` del cliente ${s.cliente}` : ""} (hoja «${s.hoja}» del documento «${s.documento}»${s.oculta ? ", hoja OCULTA en el Excel: puede estar en desuso" : ""}).`,
    s.direccion && `Dirección: ${s.direccion} (${/^WMS/i.test(s.direccion) ? "eFlow la llena y el ERP la lee: confirmación de vuelta al ERP" : "el ERP la llena y eFlow la procesa"}).`,
    s.descripcion && `Descripción: ${s.descripcion}`, s.origen && `Origen en el ERP / contacto inicial: ${s.origen}`,
    s.notas?.length && `Notas: ${s.notas.join(" · ")}`,
    `Tabla de integración: ${s.tabla_bd || "no encontrada en las bases"}.`,
    `Campos (${s.campos.length}):`,
    ...s.campos.map(c => `- ${c.campo}${c.condicion ? ` [${c.condicion}]` : ""} ${c.tipo || ""}${c.tamano ? `(${c.tamano})` : ""}${c.valores ? ` · valores: ${c.valores}` : ""}${c.valor_interfaz ? ` · se envía: ${c.valor_interfaz}` : ""}${c.json ? ` · JSON ${c.json}` : ""}${c.bd_origen ? ` · origen ${c.bd_origen}` : ""}${c.sap ? ` · SAP ${[c.sap.campo, c.sap.segmento, c.sap.tipo, c.sap.longitud].filter(Boolean).join(" ")}${c.sap.catalogo ? ` (${c.sap.catalogo})` : ""}` : ""}${c.descripcion ? ` · ${c.descripcion}` : ""}${c.ampliada ? ` · ${c.ampliada}` : ""}${c.notas ? ` · nota: ${c.notas.join("; ")}` : ""}`),
    `Estructura real por ambiente:`,
    ...["PROD", "QA"].flatMap(a => (s.ambientes[a] || []).map(b => `- ${a} · ${b.base} (${b.instancia_nombre}): ${b.error ? "sin acceso" : b.tabla ? `${b.tabla}, ${Object.keys(b.columnas).length} columnas${b.filas != null ? `, ${b.filas} filas` : ""}` : "la tabla NO existe"}`)),
    s.hallazgos.length ? `Riesgos detectados al enviar (${s.hallazgos.filter(h => h.severidad === "alta").length} que hacen fallar el envío):` : "No se detectaron diferencias entre la especificación y las bases.",
    ...s.hallazgos.map(h => `- [${h.severidad.toUpperCase()} · ${h.ambiente}] ${h.detalle}`),
  ];
  return L.filter(Boolean).join("\n");
}
