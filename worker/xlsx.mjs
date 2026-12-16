// asesor/xlsx.mjs — lectura de Excel (.xlsx / .xlsm) en Node, sin dependencias.
// Descomprime el ZIP con zlib y delega la interpretación del XML en el núcleo
// compartido con el navegador (web/src/lib/xlsx.js).
import zlib from "zlib";
import { interpretarXlsx } from "../web/src/lib/xlsx.js";
export * from "../web/src/lib/xlsx.js";

function indiceZip(buf) {
  let eocd = buf.length - 22; while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("no es un archivo Excel válido (.xlsx)");
  const n = buf.readUInt16LE(eocd + 10); let off = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  for (let i = 0; i < n; i++) {
    const metodo = buf.readUInt16LE(off + 10), comp = buf.readUInt32LE(off + 20), ln = buf.readUInt16LE(off + 28), le = buf.readUInt16LE(off + 30), lc = buf.readUInt16LE(off + 32), local = buf.readUInt32LE(off + 42);
    out.set(buf.toString("utf8", off + 46, off + 46 + ln), { metodo, comp, local });
    off += 46 + ln + le + lc;
  }
  return out;
}

/** Lee un .xlsx desde un Buffer: { hojas: [{ nombre, oculta, filas, combinadas, truncada }] } */
export function leerXlsx(buf, opciones) {
  const idx = indiceZip(buf);
  const leer = (nombre) => {
    const e = idx.get(nombre); if (!e) return null;
    const lnl = buf.readUInt16LE(e.local + 26), lel = buf.readUInt16LE(e.local + 28), ini = e.local + 30 + lnl + lel;
    const datos = buf.subarray(ini, ini + e.comp);
    return (e.metodo === 8 ? zlib.inflateRawSync(datos) : datos).toString("utf8");
  };
  return interpretarXlsx(leer, opciones);
}
