// ═══════════════════════════════════════════════════════════════════════════
// Excel (.xlsx / .xlsm) sin dependencias — núcleo compartido por el navegador
// (adjuntos del asesor) y por la ingesta en Node (asesor/ingestar.mjs).
// Un .xlsx es un ZIP de XML: workbook.xml (hojas), sharedStrings.xml (textos)
// y worksheets/sheetN.xml (celdas). Aquí solo se interpreta el XML: quien
// llama entrega una función leer(ruta) → texto de la entrada del ZIP (o null).
// Cada hoja sale como matriz de textos (fila × columna); las celdas combinadas
// se repiten en todo su rango para que los encabezados agrupados se lean bien.
// ═══════════════════════════════════════════════════════════════════════════

const ent = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&amp;/g, "&");
// texto de un <si> o <is>: concatena los <t> (rich text en varios <r>), sin la guía fonética <rPh>
const textoSi = x => [...x.replace(/<rPh[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => ent(m[1])).join("");
const attr = (tag, a) => tag.match(new RegExp(`\\s${a}="([^"]*)"`))?.[1];

// "AB12" → { c: 27, f: 11 } (base 0)
function ref(r) {
  const m = r.match(/^\$?([A-Z]+)\$?(\d+)$/); if (!m) return null;
  let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64;
  return { c: c - 1, f: +m[2] - 1 };
}
export const letraCol = c => { let s = ""; c++; while (c) { const r = (c - 1) % 26; s = String.fromCharCode(65 + r) + s; c = Math.floor((c - 1) / 26); } return s; };

// fecha serial de Excel → AAAA-MM-DD (solo si el estilo de la celda es de fecha)
const FMT_FECHA = new Set([14, 15, 16, 17, 22, 27, 30, 36, 45, 46, 47, 50, 57]);
const fechaSerial = n => new Date(Math.round((n - 25569) * 86400000)).toISOString().slice(0, n % 1 ? 16 : 10).replace("T", " ");

// Entradas del ZIP que hacen falta para leer el libro (para descomprimir solo esas)
export const entradaNecesaria = n => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(n);

/**
 * Interpreta un libro de Excel. leer(ruta) devuelve el XML de una entrada del ZIP o null.
 * Devuelve { hojas: [{ nombre, oculta, filas: string[][], combinadas, truncada }] }.
 * maxFilas limita cada hoja (protege de hojas con cientos de miles de filas).
 */
export function interpretarXlsx(leer, { maxFilas = 20000, maxCols = 200 } = {}) {
  const wb = leer("xl/workbook.xml");
  if (!wb) throw new Error("no es un archivo Excel válido (.xlsx)");
  const rels = leer("xl/_rels/workbook.xml.rels") || "";
  const destino = {};
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], "Id"), t = attr(m[0], "Target");
    if (id && t) destino[id] = t.startsWith("/") ? t.slice(1) : `xl/${t.replace(/^\.\//, "")}`;
  }
  const ss = leer("xl/sharedStrings.xml");
  const textos = ss ? [...ss.matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map(m => m[1] ? textoSi(m[1]) : "") : [];
  // estilos con formato de fecha
  const st = leer("xl/styles.xml") || "";
  const fmtPropios = new Set([...st.matchAll(/<numFmt\b[^>]*>/g)]
    .filter(m => /[dy]/i.test(ent(attr(m[0], "formatCode") || "").replace(/"[^"]*"|\[[^\]]*\]/g, ""))).map(m => +attr(m[0], "numFmtId")));
  const xfs = (st.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] || "").match(/<xf\b[^>]*\/?>/g) || [];
  const esFecha = xfs.map(x => { const id = +(attr(x, "numFmtId") || 0); return FMT_FECHA.has(id) || fmtPropios.has(id); });

  const hojas = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*\/?>/g)) {
    const nombre = ent(attr(m[0], "name") || ""), rid = attr(m[0], "r:id"), oculta = /hidden/i.test(attr(m[0], "state") || "");
    const xml = destino[rid] && leer(destino[rid]);
    if (!xml) continue;
    const filas = [];
    let truncada = false;
    for (const fm of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
      const nf = +(attr(fm[1], "r") || filas.length + 1) - 1;
      if (nf >= maxFilas) { truncada = true; break; }
      let colSig = 0;
      for (const cm of fm[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const a = cm[1], cuerpo = cm[2] || "";
        const r = attr(a, "r") ? ref(attr(a, "r")) : { c: colSig, f: nf };
        if (!r) continue;
        colSig = r.c + 1;
        if (r.c >= maxCols) continue;
        const t = attr(a, "t"), s = +(attr(a, "s") || 0);
        const v = cuerpo.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        let val;
        if (t === "s") val = v != null ? textos[+v] ?? "" : "";
        else if (t === "inlineStr") val = textoSi(cuerpo.match(/<is>([\s\S]*?)<\/is>/)?.[1] || "");
        else if (t === "b") val = v === "1" ? "VERDADERO" : "FALSO";
        else if (t === "e" || t === "str") val = v != null ? ent(v) : "";
        else if (v != null) {
          const n = Number(v);
          val = esFecha[s] && Number.isFinite(n) && n > 0 && n < 2958466 ? fechaSerial(n) : Number.isFinite(n) ? String(+n.toPrecision(15)) : ent(v);
        } else continue;
        val = val.replace(/\r\n?/g, "\n").trim();
        if (!val) continue;
        (filas[nf] ||= [])[r.c] = val;
      }
    }
    // celdas combinadas: el valor de la esquina se repite en todo el rango
    const combinadas = [...xml.matchAll(/<mergeCell\b[^>]*ref="([A-Z]+\d+):([A-Z]+\d+)"/g)].map(x => [ref(x[1]), ref(x[2])]).filter(([a, b]) => a && b);
    for (const [a, b] of combinadas) {
      const v = filas[a.f]?.[a.c]; if (v == null) continue;
      for (let f = a.f; f <= Math.min(b.f, maxFilas - 1); f++)
        for (let c = a.c; c <= Math.min(b.c, maxCols - 1); c++) if (filas[f]?.[c] == null) (filas[f] ||= [])[c] = v;
    }
    const densas = [];
    for (let i = 0; i < filas.length; i++) densas[i] = filas[i] ? Array.from(filas[i], x => x ?? "") : [];
    hojas.push({ nombre, oculta, filas: densas, combinadas: combinadas.length, truncada });
  }
  return { hojas };
}

// ── Interpretación del contenido ────────────────────────────────────────────
export const normTxt = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();

// Columnas de una «guía de modelado de interfaces» (ePRAC): rótulo normalizado → clave.
// La primera «campo» es el campo de eFlow; la segunda, el campo del ERP de origen (SAP).
const ROT_INTERFAZ = [
  [/^nombre tabla$/, "tabla"], [/^condicion$/, "condicion"], [/^campo$/, "campo"], [/^listado interfaces/, "json"],
  [/^contacto inicial/, "bd_origen"], [/^suite /, "suite"], [/^tipo$/, "tipo"], [/^tamano$/, "tamano"], [/^valores$/, "valores"],
  [/^segmento$/, "sap_segmento"], [/^longitud$/, "sap_longitud"], [/^tipo de dato$/, "sap_tipo"], [/^catalogo$/, "sap_catalogo"],
  [/^descripcion$/, "descripcion"], [/^valor de la interfaz$/, "valor_interfaz"], [/^descripcion ampliada$/, "ampliada"], [/^pricing$/, "pricing"],
];
// Fila de encabezados de una especificación de interfaz: trae CAMPO y TIPO (y TAMAÑO o LONGITUD)
export function filaEncabezadoInterfaz(filas) {
  for (let i = 0; i < Math.min(filas.length, 40); i++) {
    const n = (filas[i] || []).map(normTxt);
    if (n.includes("campo") && n.includes("tipo") && (n.includes("tamano") || n.includes("longitud"))) return i;
  }
  return -1;
}

/**
 * Hoja de especificación de interfaz → { interfaz, tabla, direccion, descripcion, origen, notas, campos[] }.
 * Cada campo: { campo, condicion, requerido, auto, tipo, tamano, valores, descripcion, valor_interfaz,
 *   ampliada, json, bd_origen, sap: { campo, segmento, longitud, tipo, catalogo }, notas }.
 */
export function interpretarHojaInterfaz(hoja) {
  const F = hoja.filas, h = filaEncabezadoInterfaz(F);
  if (h < 0) return null;
  // encabezado de la hoja: PROYECTO / INTERFAZ / DIRECCIÓN / DESCRIPCION / CONTACTO INICIAL
  const cab = {}, notasCab = new Set();
  const ROT_CAB = { proyecto: "proyecto", interfaz: "interfaz", direccion: "direccion", descripcion: "descripcion", "contacto inicial": "origen" };
  for (let i = 0; i < h; i++) {
    const fila = F[i] || [];
    const k = fila.findIndex(x => ROT_CAB[normTxt(x)]);
    if (k < 0) { fila.filter(Boolean).forEach(x => notasCab.add(x)); continue; }
    const clave = ROT_CAB[normTxt(fila[k])];
    const valores = [...new Set(fila.slice(k + 1).filter(Boolean))];
    if (valores[0] && !cab[clave]) cab[clave] = valores[0];
    valores.slice(1).forEach(x => notasCab.add(x));
  }
  // columnas
  const enc = F[h].map(normTxt), col = {};
  let vistoCampo = false;
  enc.forEach((e, i) => {
    if (!e) return;
    if (e === "campo") { if (!vistoCampo) { col.campo = i; vistoCampo = true; } else if (col.sap_campo == null) col.sap_campo = i; return; }
    const r = ROT_INTERFAZ.find(([re]) => re.test(e));
    if (r && col[r[1]] == null) col[r[1]] = i;
  });
  const conocidas = new Set(Object.values(col));
  const campos = [];
  for (let i = h + 1; i < F.length; i++) {
    const fila = F[i] || [];
    const v = k => (col[k] != null ? fila[col[k]] || "" : "").trim();
    const campo = v("campo").toUpperCase().replace(/\s+/g, "");
    if (!campo || !/^[A-Z0-9_]+$/.test(campo)) continue;
    const condicion = v("condicion").toUpperCase();
    const notas = fila.map((x, j) => (x && !conocidas.has(j) ? (F[h][j] ? `${F[h][j]}: ${x}` : x) : null)).filter(Boolean);
    const tam = v("tamano").match(/\d+/)?.[0];
    campos.push({
      campo, tabla: v("tabla").toUpperCase() || null, condicion: condicion || null,
      requerido: /\bREQ/.test(condicion), auto: /AUTO|PK/.test(condicion),
      tipo: v("tipo").toUpperCase() || null, tamano: tam ? +tam : null, valores: v("valores") || null,
      descripcion: v("descripcion") || null, valor_interfaz: v("valor_interfaz") || null, ampliada: v("ampliada") || null,
      json: v("json") || null, bd_origen: v("bd_origen") || v("suite") || null,
      sap: (v("sap_campo") || v("sap_segmento") || v("sap_longitud")) ? { campo: v("sap_campo") || null, segmento: v("sap_segmento") || null,
        longitud: v("sap_longitud").match(/\d+/) ? +v("sap_longitud").match(/\d+/)[0] : null, tipo: v("sap_tipo") || null, catalogo: v("sap_catalogo") || null } : null,
      notas: notas.length ? notas : null,
    });
  }
  if (!campos.length) return null;
  // nombre de la interfaz y tabla: la columna NOMBRE TABLA manda; si no, el rótulo INTERFAZ
  const tablaCol = campos.find(c => c.tabla)?.tabla;
  const interfaz = (cab.interfaz || tablaCol || hoja.nombre).split(/\s+-\s+|:/)[0].trim();
  return { interfaz, tabla: tablaCol || null, proyecto: cab.proyecto || null, direccion: cab.direccion || null, descripcion: cab.descripcion || null,
    origen: cab.origen || null, interfaz_rotulo: cab.interfaz || null, notas: [...notasCab], campos };
}

/**
 * Hoja de datos cualquiera → { encabezado, columnas: [{ nombre, tipo, llenas, distintos, max_largo, ejemplos }], filas: [[...]] }.
 * El encabezado es la primera fila con 2 o más textos seguida de filas con datos.
 */
export function perfilarHoja(hoja) {
  const F = hoja.filas.map(f => f || []);
  const llenas = F.map(f => f.filter(Boolean).length);
  let h = F.findIndex((f, i) => llenas[i] >= 2 && f.filter(Boolean).every(x => x.length <= 80 && !/^-?\d+([.,]\d+)?$/.test(x)) && llenas.slice(i + 1, i + 4).some(n => n >= 2));
  if (h < 0) h = F.findIndex(f => f.some(Boolean));
  if (h < 0) return { encabezado: -1, columnas: [], filas: [] };
  const ancho = Math.max(...F.map(f => f.length));
  const nombres = Array.from({ length: ancho }, (_, j) => F[h][j] || `Columna ${letraCol(j)}`);
  const datos = F.slice(h + 1).filter(f => f.some(Boolean));
  const columnas = nombres.map((nombre, j) => {
    const vals = datos.map(f => f[j]).filter(Boolean);
    if (!vals.length && !F[h][j]) return null;
    const num = vals.filter(x => /^-?\d+([.,]\d+)?$/.test(x)).length, fecha = vals.filter(x => /^\d{4}-\d{2}-\d{2}/.test(x)).length;
    const cuenta = {}; vals.forEach(x => { cuenta[x] = (cuenta[x] || 0) + 1; });
    const top = Object.entries(cuenta).sort((a, b) => b[1] - a[1]);
    return { nombre, letra: letraCol(j), tipo: !vals.length ? "vacía" : num === vals.length ? "número" : fecha === vals.length ? "fecha" : "texto",
      llenas: vals.length, distintos: top.length, max_largo: Math.max(0, ...vals.map(x => x.length)),
      ejemplos: top.slice(0, 6).map(([x, n]) => (n > 1 ? `${x.slice(0, 60)} (×${n})` : x.slice(0, 60))) };
  }).filter(Boolean);
  return { encabezado: h, columnas, filas: datos };
}

// Texto plano de una hoja (para el modelo o la búsqueda): una línea por fila, celdas con « | »
export const textoHoja = (hoja, max = 60000) => {
  let out = "";
  for (let i = 0; i < hoja.filas.length && out.length < max; i++) {
    const f = hoja.filas[i]; if (!f?.some(Boolean)) continue;
    // las celdas combinadas repiten el mismo valor: se deja una sola vez seguida
    const c = f.filter((x, j) => x && x !== f[j - 1]);
    out += `${i + 1}: ${c.map(x => x.replace(/\n/g, " / ")).join(" | ")}\n`;
  }
  return out.slice(0, max);
};
