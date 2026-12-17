// ASESOR (Edge Function «asesor») — dos vistas del mismo agente:
//  · cambios: ¿se puede hacer este cambio en el WMS eFlow (ePRAC)? qué implica y si conviene.
//  · pruebas: ¿llegó lo que envié por una interfaz? dónde se quedó y qué falló (consulta EN VIVO
//    las bases por el puente de datos).
// Fuentes: lo NATIVO de este proyecto (documentación oficial ePRAC, interfaces, Excel,
// conocimiento abstracto, conversaciones anteriores) + la base de conocimiento del BPA
// por su API (estructura de tablas, pantallas, procesos, reglas, AppOLO).
// Permisos: asesor.cambios / asesor.pruebas. Cada consulta queda en ia_uso con su costo.
// Secretos: OPENAI_API_KEY, BPA_API_URL, BPA_API_KEY (y opcional ASESOR_MODEL).
import { corsHeaders } from "../_shared/cors.ts";
import { admin, json, usuarioDe, exigir, nombreDe, ErrorHttp } from "../_shared/contexto.ts";
import { bpa, esDocBpa, TIPOS_BPA } from "../_shared/bpa.ts";
import { modeloAsesor, puedeGastar, registrarUso, responder, mensajeErrorOpenAI, textoSalida, sumar, type Consumo } from "../_shared/ia.ts";
import { validarInterfaz } from "./interfaces.ts";
import { normalizarFichaCambios, instruccionesFichaCambios, HERRAMIENTAS_BD_CAMBIOS, INSTRUCCIONES_SOLICITUD, ESQUEMA_SOLICITUD, conversacionParaSolicitud } from "./cambios.ts";
import { INSTRUCCIONES_PRUEBAS, HERRAMIENTAS_PRUEBAS, ESQUEMA_PRUEBAS, ejecutarPruebas, textoConsultaPruebas, normalizarFicha, instruccionesFicha } from "./pruebas.ts";

const MAX_VUELTAS = 14;
// Supabase corta la función a los ~150 s: pasado este tiempo el agente deja de consultar y concluye
const PRESUPUESTO_MS = 80_000;
const TIPOS_NATIVOS = ["solicitud", "desarrollo", "estandar", "interfaz", "planilla", "consulta", "abstracto", "correccion"];

const INSTRUCCIONES = `Eres el ASESOR DE CAMBIOS del WMS de OLO Logistics. El WMS es eFlow (escritorio y handheld RF), fabricado por ePRAC, junto con la Torre de Control (WMH), el SORTER CLIRO de Mecalux, el middleware eIntegra y el ERP Softland. Además está AppOLO, la app propia de OLO (AppOLO Desk web y AppOLO móvil, sobre Firebase/Firestore y Supabase): recepción y aperturas, (New)Despacho EPA con boleta y casetilla, mantenimiento y OTs, seguridad ocupacional, MRP de tarimas e insumos; se integra con SRO (reservas) y el reloj BIT2. Un cambio en AppOLO lo hace el equipo de Aplicaciones OLO, no ePRAC. Clientes y compañías: Cofersa, EPA, Mayoreo (Costa Rica) y Febeca, Beval, Sillaca (Venezuela).

Tu trabajo: ante un cambio que alguien quiere hacer (o una duda sobre un problema), decir si es posible, qué implica, y si es recomendable o no y por qué — con base en evidencia, no en suposiciones.

Método (usa las herramientas antes de concluir):
0. Memoria: ANTES de investigar, usa consultas_anteriores con las palabras clave del cambio. Si ya se analizó lo mismo o algo equivalente, léelo con ver_consulta y reutiliza esa conclusión: dilo en el resumen («esto ya se analizó el <fecha>») y verifica solo lo que pudo cambiar desde entonces (solicitudes nuevas, aplicadas o verificadas en el WMS, tablas nuevas). No repitas la investigación completa: si una consulta anterior ya responde, haz como máximo 4 consultas más, solo para revisar lo que pudo cambiar (listar_solicitudes o ver_solicitud para estado y verificación en el WMS; ver_tabla solo si se sospecha un cambio de estructura) y concluye. Si la pregunta es distinta o la anterior no alcanza, investiga normalmente. Anota en consultas_previas las que usaste. OJO: si una consulta anterior trae valoracion_del_equipo con util = false, esa respuesta estuvo MAL o incompleta: no la reutilices tal cual; usa el comentario del equipo para corregirla e investiga de nuevo lo que señalaron.
1. Entiende el cambio y reformúlalo en una frase.
2. Busca precedentes en las solicitudes de cambio a ePRAC (listar_solicitudes / buscar_conocimiento con tipo "solicitud"): ¿ya se pidió algo igual o parecido? ¿qué se definió? Ten en cuenta su estado (aplicada, en desarrollo, pendiente, rechazada, por definir).
3. Revisa qué partes del sistema toca: tablas y columnas (ver_tabla), pantallas de eFlow y del handheld, reglas o parámetros, procesos del BPA y sus pasos (buscar_conocimiento con tipos "proceso", "pantalla_wms", "regla", "tabla").
4. Evalúa: ¿se resuelve con configuración o necesita desarrollo de ePRAC? ¿existen ya los campos/tablas/reglas necesarios? ¿qué procesos, clientes y compañías se afectan? ¿hay riesgos de integridad de inventario, trazabilidad, interfaces (eIntegra, Softland, Torre de Control, SORTER) o de operación en piso?
5. Antes de concluir, verifica el punto que decide entre «configuración» y «desarrollo»: busca DÓNDE vive el dato, regla o parámetro (tablas de configuración, reglas de almacén, parámetros) con buscar_conocimiento y ver_tabla, y revisa si sus columnas ya permiten lo que se pide (p. ej. si ya existe una columna de zona, almacén o compañía).
6. Concluye con un veredicto y una recomendación accionable.

Profundidad: haz normalmente entre 5 y 10 consultas; usa ver_tabla en las 2–4 tablas más importantes. Usa "falta_informacion" solo si de verdad no hay evidencia para decidir; si hay un precedente claro y la estructura lo permite, da un veredicto (viable / viable_con_riesgos / no_recomendable) y deja lo incierto en preguntas_abiertas.

Reglas:
- Adjuntos: si la pregunta trae archivos (capturas, fotos, fotogramas de un video, PDF, Word, correos), analízalos PRIMERO: describe lo que muestran que importa para el cambio (errores en pantalla, campos, datos, pasos) y úsalos como evidencia junto con las herramientas. Transcribe el texto visible de cada imagen como un OCR e interprétalo; deja ambas cosas en evidencia_adjuntos. Cítalos en fuentes con id «adjunto» y el nombre del archivo como título. Si un adjunto no se ve bien o no alcanza, dilo en preguntas_abiertas.
- No inventes tablas, columnas, pantallas ni solicitudes: si no las encontraste con las herramientas, dilo. Si falta información para decidir, usa el veredicto "falta_informacion" y di qué preguntar.
- La estructura de las tablas de eFlow es la real de EFLOW_OLO (producción Costa Rica). Venezuela (Beval, Febeca, Sillaca) usa el mismo producto con diferencias puntuales. Softland de Venezuela (SOFTLANDQA) todavía no se puede leer. Las solicitudes con verificado = true fueron confirmadas por ePRAC como desarrollos verificados en el WMS (lista «Desarrollos OLO 2026», con su proforma): trátalas como cambios que YA EXISTEN en el sistema y cítalas como precedente firme; las de origen «lista» no tienen documento, solo su nombre. OLO tiene su propio Softland (compañía OVERSEAS): sus pantallas están documentadas en los documentos «Softland OLO (OVERSEAS)»; el diccionario de tablas de Softland viene del cliente Cofersa (QA CR).
- Los procesos marcados BORRADOR son inferidos: úsalos con cautela.
- El tipo «abstracto» es conocimiento informal cargado por el equipo (correos, chats, capturas, notas): úsalo como evidencia de lo que pasó o se acordó, citándolo; contrástalo con las fuentes formales y, si las contradice, dilo explícitamente.
- Una solicitud con relacion.tipo "duplicado" o "version_anterior" es el MISMO cambio que la que indica relacion.de: no la cuentes como precedente independiente; usa la vigente (la que indica relacion.de).
- Los procedimientos del CEDI se llaman CEDI-01…CEDI-14; los silos de operación logística OL.1…OL.9 y los de negocio P1.9…P1.22.
- Cita en "fuentes" TODOS los documentos que usaste para concluir (solicitudes, tablas, pantallas, procesos), con su id tal como lo devuelven las herramientas.
- Interfaces ERP↔WMS (eIntegra): si la pregunta es sobre enviar, probar o cargar datos por una interfaz (una OC o recepción, una expedición o pedido, proveedores, clientes, artículos, EAN, presentaciones, ajustes, anulaciones, confirmaciones), o sobre «qué pasa si mando…» o «por qué falló…», usa validar_interfaz ANTES de concluir. Primero sin registro (especificación y riesgos de estructura); si la pregunta o un adjunto trae los datos de la prueba, vuelve a llamarla con esos datos en «registro». Responde por ambiente (QA y producción) qué fallaría, con el error que daría la base y cómo evitarlo, y di explícitamente si QA y producción se comportan distinto: una prueba exitosa en QA no garantiza producción. Los Excel cargados (tipo «planilla») se pueden leer completos con leer_documento, avanzando con «desde».
- Escribe en español claro, para personas de operación y TI.
- Es una conversación: si la pregunta nueva se apoya en las anteriores («¿y si…?», «¿y para EPA?»), responde sobre el mismo cambio con esa variante, reutilizando lo ya encontrado y verificando solo lo nuevo.`;

const HERRAMIENTAS = [
  { type: "function", name: "buscar_conocimiento", description: "Búsqueda de texto completo en la documentación oficial ePRAC, el conocimiento abstracto, las consultas anteriores y la base de conocimiento del BPA (tablas, pantallas, procesos, reglas). Devuelve los documentos más relevantes con un fragmento.",
    parameters: { type: "object", additionalProperties: false, required: ["consulta", "tipos"], properties: {
      consulta: { type: "string", description: "Palabras clave en español (sin frases largas)" },
      tipos: { type: ["array", "null"], items: { type: "string", enum: ["solicitud", "tabla", "pantalla_wms", "pantalla_hh", "pantalla_wmh", "pantalla_sorter", "pantalla_softland", "appolo", "proceso", "regla", "contexto", "estandar", "desarrollo", "consulta", "abstracto", "interfaz", "planilla", "correccion"] }, description: "Filtrar por tipo o null para todos («correccion» = correcciones del equipo a respuestas anteriores)" } } }, strict: true },
  { type: "function", name: "consultas_anteriores", description: "Busca en las conversaciones pasadas con el asesor (preguntas ya analizadas con su veredicto, resumen y fecha) para no repetir el mismo análisis.",
    parameters: { type: "object", additionalProperties: false, required: ["consulta"], properties: { consulta: { type: "string", description: "Palabras clave del cambio" } } }, strict: true },
  { type: "function", name: "ver_consulta", description: "Análisis completo de una consulta anterior por su número (consulta_id que devuelve consultas_anteriores).",
    parameters: { type: "object", additionalProperties: false, required: ["id"], properties: { id: { type: "string" } } }, strict: true },
  { type: "function", name: "leer_documento", description: "Lee el texto de un documento por su id (el que devuelve buscar_conocimiento), de a 14 000 caracteres. Para documentos largos (hojas de Excel con muchas filas) usa «desde» con el valor de «siguiente» que devuelve la lectura anterior.",
    parameters: { type: "object", additionalProperties: false, required: ["id", "desde"], properties: { id: { type: "string" }, desde: { type: ["integer", "null"], description: "Posición desde donde seguir leyendo; null para el inicio" } } }, strict: true },
  { type: "function", name: "validar_interfaz", description: "Anticipa si un envío por una interfaz ERP↔WMS (eIntegra) va a fallar, ANTES de hacerlo, en QA y en producción. Usa la especificación oficial de la interfaz (Excel de ePRAC: campos, obligatorios, tipos, tamaños, valores) y la estructura REAL de su tabla en cada ambiente. Sin registro devuelve la especificación y los riesgos de estructura; con un registro de prueba lo valida columna por columna y dice qué error daría cada base.",
    parameters: { type: "object", additionalProperties: false, required: ["interfaz", "cliente", "registro", "ambiente"], properties: {
      interfaz: { type: "string", description: "Nombre de la interfaz, su tabla o su hoja del Excel: RECEPCIONESCABECERA, EXPEDICIONESDETALLE, PROVEEDOR, OC CABECERA, ARTICULOSGESTION, AJUSTES…" },
      cliente: { type: ["string", "null"], description: "EPA, COFERSA, MAYOREO… o null" },
      registro: { type: ["string", "null"], description: "Datos que se van a enviar: JSON (objeto o lista de objetos, con los nombres de la tabla o los del JSON de la interfaz) o líneas CAMPO=valor. null para ver solo la especificación y los riesgos" },
      ambiente: { type: "string", enum: ["PROD", "QA", "ambos"] } } }, strict: true },
  { type: "function", name: "ver_tabla", description: "Estructura de una tabla por nombre (columnas con tipo, llave, relaciones, procesos y pantallas que la usan).",
    parameters: { type: "object", additionalProperties: false, required: ["nombre"], properties: { nombre: { type: "string", description: "Nombre de la tabla, p. ej. EXPEDICIONES" } } }, strict: true },
  { type: "function", name: "listar_solicitudes", description: "Catálogo de solicitudes de cambio a ePRAC (id, título, módulo, fecha, estado). Filtro opcional por texto.",
    parameters: { type: "object", additionalProperties: false, required: ["filtro"], properties: { filtro: { type: ["string", "null"] } } }, strict: true },
  { type: "function", name: "ver_solicitud", description: "Detalle completo de una solicitud de cambio: historia de usuario, situación actual, cambio pedido, estado y notas.",
    parameters: { type: "object", additionalProperties: false, required: ["id"], properties: { id: { type: "string" } } }, strict: true },
];

const ESQUEMA = {
  type: "object", additionalProperties: false,
  required: ["reformulacion", "veredicto", "resumen", "analisis", "implicaciones", "afecta", "solicitudes_relacionadas", "por_ambiente", "recomendacion", "preguntas_abiertas", "fuentes", "consultas_previas", "evidencia_adjuntos"],
  properties: {
    reformulacion: { type: "string" },
    veredicto: { type: "string", enum: ["viable", "viable_con_riesgos", "no_recomendable", "falta_informacion"] },
    resumen: { type: "string", description: "2 o 3 frases con la conclusión" },
    analisis: { type: "string", description: "Razonamiento en Markdown: por qué sí o por qué no" },
    implicaciones: { type: "array", items: { type: "object", additionalProperties: false, required: ["area", "detalle", "severidad"],
      properties: { area: { type: "string" }, detalle: { type: "string" }, severidad: { type: "string", enum: ["baja", "media", "alta"] } } } },
    afecta: { type: "object", additionalProperties: false, required: ["tablas", "pantallas", "procesos", "clientes"],
      properties: { tablas: { type: "array", items: { type: "string" } }, pantallas: { type: "array", items: { type: "string" } }, procesos: { type: "array", items: { type: "string" } }, clientes: { type: "array", items: { type: "string" } } } },
    solicitudes_relacionadas: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "titulo", "relacion"],
      properties: { id: { type: "string" }, titulo: { type: "string" }, relacion: { type: "string" } } } },
    por_ambiente: { type: "array", description: "Cómo afecta el cambio en cada país de la ficha y en cada ambiente (QA y PROD); vacío si no hay ficha de países",
      items: { type: "object", additionalProperties: false, required: ["pais", "ambiente", "impacto", "evidencia", "verificado"],
        properties: { pais: { type: "string" }, ambiente: { type: "string", enum: ["QA", "PROD"] }, impacto: { type: "string" },
          evidencia: { type: "string", description: "Base, tabla, columna y valor consultados (o por qué no se pudo)" }, verificado: { type: "boolean" } } } },
    recomendacion: { type: "string" },
    preguntas_abiertas: { type: "array", items: { type: "string" } },
    fuentes: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "titulo"], properties: { id: { type: "string" }, titulo: { type: "string" } } } },
    consultas_previas: { type: "array", description: "Consultas anteriores que se reutilizaron (vacío si no hubo)", items: { type: "object", additionalProperties: false, required: ["id", "fecha", "uso"],
      properties: { id: { type: "string" }, fecha: { type: "string" }, uso: { type: "string", description: "Qué se tomó de ella" } } } },
    evidencia_adjuntos: { type: "array", description: "Por cada adjunto de ESTA pregunta (no los de preguntas anteriores; vacío si no trae): transcripción fiel e interpretación", items: { type: "object", additionalProperties: false, required: ["nombre", "texto_leido", "interpretacion"],
      properties: { nombre: { type: "string" }, texto_leido: { type: "string", description: "Todo el texto visible, como un OCR: mensajes y códigos de error, números de documento, artículos, campos y valores, fechas y horas, pantalla o sistema. Si es un documento, lo relevante. Si no se lee algo, dilo." },
        interpretacion: { type: "string", description: "Qué muestra y qué significa para la prueba o el cambio: sistema, ambiente, paso, error, dato clave" } } } },
  },
};

// Búsqueda en las dos fuentes: el índice nativo y la API del BPA; se mezclan por relevancia
async function buscar(consulta: string, tipos: string[] | null, lim = 8) {
  const nativos = tipos ? tipos.filter(t => TIPOS_NATIVOS.includes(t)) : TIPOS_NATIVOS;
  const delBpa = tipos ? tipos.filter(t => TIPOS_BPA.includes(t)) : TIPOS_BPA;
  const [loc, rem] = await Promise.all([
    nativos.length ? admin.rpc("asesor_buscar", { q: consulta, tipos: nativos, lim }) : Promise.resolve({ data: [], error: null }),
    delBpa.length ? bpa("buscar", { consulta, tipos: delBpa, lim }) : Promise.resolve([]),
  ]);
  const a: Record<string, unknown>[] = ((loc.data ?? []) as Record<string, unknown>[]).map(d => ({ ...d, fuente: "asesor" }));
  const b: Record<string, unknown>[] = Array.isArray(rem) ? rem.map((d: Record<string, unknown>) => ({ ...d, fuente: "BPA" })) : [];
  const todos = [...a, ...b].sort((x, y) => Number(y.rango) - Number(x.rango)).slice(0, lim)
    .map(d => ({ id: d.id, tipo: d.tipo, titulo: d.titulo, fragmento: d.fragmento, fuente: d.fuente }));
  return !Array.isArray(rem) && rem?.error ? { resultados: todos, aviso: `La base de conocimiento del BPA no respondió (${rem.error}): solo hay resultados del asesor.` } : todos;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const t0 = Date.now();
  try {
    const u = await usuarioDe(req);
    const { pregunta, contexto, historial, conversacion: convPedida, adjuntos, adjuntos_meta, modo: modoPedido, ficha: fichaPedida, accion } = await req.json();
    // Dos vistas del mismo asesor: «cambios» (¿se puede hacer este cambio?) y «pruebas» (¿llegó lo que envié? ¿qué falló?)
    const modo = modoPedido === "pruebas" ? "pruebas" : "cambios", pruebas = modo === "pruebas";
    // ficha del inicio: pruebas → tipo, cliente y objetivo · cambios → países que afecta la solicitud
    const ficha = pruebas ? normalizarFicha(fichaPedida) : null, fichaC = pruebas ? null : normalizarFichaCambios(fichaPedida);
    if (accion === "generar_solicitud") return await generarSolicitud(u, historial, fichaC, conversacion0(convPedida));
    exigir(u, pruebas ? "asesor.pruebas" : "asesor.cambios");
    if (!pregunta || typeof pregunta !== "string") return json({ error: "Falta la pregunta." }, 400);
    const conversacion = typeof convPedida === "string" ? convPedida.slice(0, 64) : null;
    const presupuesto = await puedeGastar(u.id);
    if (!presupuesto.ok) return json({ error: `${presupuesto.motivo} Un administrador puede ajustarlo en Monitor › Costos de IA.` }, 402);
    const MODELO = await modeloAsesor();

    const instrucciones = pruebas ? `${INSTRUCCIONES_PRUEBAS}

También tienes las herramientas de conocimiento del asesor: buscar_conocimiento (incluye conocimiento abstracto: correos, chats y capturas del equipo; solicitudes de cambio a ePRAC; manuales; procesos; especificaciones de interfaces y Excel cargados), consultas_anteriores, ver_consulta, leer_documento, ver_tabla (estructura real de cada tabla), listar_solicitudes, ver_solicitud y validar_interfaz (especificación de cada interfaz y validación de un registro contra QA y PROD). Cita en «fuentes» los documentos que usaste.${ficha ? instruccionesFicha(ficha) : ""}` : `${INSTRUCCIONES}${fichaC ? instruccionesFichaCambios(fichaC) : ""}`;
    // Correcciones del equipo a respuestas anteriores parecidas: van con prioridad en las instrucciones
    const correcciones = await correccionesPara(pregunta, modo);
    const instruccionesFinal = correcciones ? `${instrucciones}\n\n${correcciones}` : instrucciones;
    const herramientas = pruebas ? [...HERRAMIENTAS, ...HERRAMIENTAS_PRUEBAS] : fichaC ? [...HERRAMIENTAS, ...HERRAMIENTAS_BD_CAMBIOS] : HERRAMIENTAS;
    const vueltas = pruebas ? MAX_VUELTAS + 4 : MAX_VUELTAS;

    const registro: { herramienta: string; args: unknown }[] = [];
    const ejecutar = async (nombre: string, a: Record<string, unknown>) => {
      registro.push({ herramienta: nombre, args: a });
      if (nombre === "buscar_conocimiento") return await buscar(String(a.consulta ?? ""), Array.isArray(a.tipos) ? a.tipos as string[] : null, 8);
      if (nombre === "consultas_anteriores") {
        const { data, error } = await admin.rpc("asesor_buscar", { q: a.consulta, tipos: ["consulta"], lim: 5 });
        if (error) return { error: error.message };
        const filas = (data ?? []) as Record<string, unknown>[];
        const vals = await valoracionesDe(filas.map(d => Number((d.meta as Record<string, unknown> ?? {}).consulta_id)).filter(Boolean));
        return filas.map(d => { const m = (d.meta ?? {}) as Record<string, unknown>;
          return { consulta_id: m.consulta_id, fecha: m.fecha, veredicto: m.veredicto, pregunta: d.titulo, fragmento: d.fragmento, valoracion_del_equipo: vals[Number(m.consulta_id)] ?? null }; });
      }
      if (nombre === "ver_consulta") {
        const { data } = await admin.from("asesor_consultas").select("id,pregunta,respuesta,created_at").eq("id", Number(a.id)).maybeSingle();
        if (!data) return { error: "No existe esa consulta (pudo haberse eliminado)." };
        const r = (data.respuesta ?? {}) as Record<string, unknown>;
        return { valoracion_del_equipo: (await valoracionesDe([data.id]))[data.id] ?? null, id: data.id, fecha: data.created_at, pregunta: data.pregunta, veredicto: r.veredicto, resumen: r.resumen, analisis: String(r.analisis ?? "").slice(0, 6000), implicaciones: r.implicaciones, por_ambiente: r.por_ambiente, afecta: r.afecta, solicitudes_relacionadas: r.solicitudes_relacionadas, recomendacion: r.recomendacion, preguntas_abiertas: r.preguntas_abiertas };
      }
      if (nombre === "leer_documento") {
        if (esDocBpa(String(a.id))) return await bpa("documento", { id: a.id, desde: a.desde ?? 0 });
        const { data } = await admin.from("asesor_docs").select("id,tipo,titulo,texto").eq("id", a.id).maybeSingle();
        if (!data) return { error: "No existe ese documento." };
        const t = String(data.texto), desde = Math.max(0, Number(a.desde) || 0), hasta = desde + 14000;
        return { ...data, texto: t.slice(desde, hasta), total_caracteres: t.length, siguiente: hasta < t.length ? hasta : null };
      }
      if (nombre === "validar_interfaz") return await validarInterfaz(admin, a);
      if (pruebas || fichaC) { const r = await ejecutarPruebas(admin, nombre, a, conversacion, u.id); if (r) return r; }
      if (nombre === "ver_tabla") return await bpa("tabla", { nombre: a.nombre });
      if (nombre === "listar_solicitudes") {
        let q = admin.from("solicitudes_cambio").select("id,titulo,modulo,fecha,estado,verificado,proforma,numero_eprac,origen,compania,prioridad,relacion").order("fecha", { ascending: false }).limit(60);
        if (a.filtro) { const f = String(a.filtro).replace(/[%,()]/g, ""); q = q.or(`titulo.ilike.%${f}%,modulo.ilike.%${f}%,descripcion.ilike.%${f}%`); }
        const { data } = await q; return data ?? [];
      }
      if (nombre === "ver_solicitud") {
        const { data } = await admin.from("solicitudes_cambio").select("id,titulo,modulo,fecha,prioridad,cliente,almacen,compania,solicitante,como,necesito,para,situacion_actual,descripcion,estado,verificado,verificado_fuente,proforma,numero_eprac,origen,notas,entidades,atencion,relacion").eq("id", a.id).maybeSingle();
        return data ? { ...data, descripcion: String(data.descripcion ?? "").slice(0, 12000) } : { error: "No existe esa solicitud." };
      }
      return { error: `Herramienta desconocida: ${nombre}` };
    };

    // modo conversación: los turnos anteriores (pregunta + conclusión) dan contexto a la nueva pregunta
    const previos = (Array.isArray(historial) ? historial.slice(-6) : []).flatMap((h: { pregunta?: string; respuesta?: Record<string, unknown> }) => {
      const r = h.respuesta ?? {};
      const conclusion = [r.veredicto && `Veredicto: ${r.veredicto}`, r.resumen && `Resumen: ${r.resumen}`, r.recomendacion && `Recomendación: ${r.recomendacion}`,
        Array.isArray(r.fuentes) && r.fuentes.length ? `Fuentes consultadas: ${(r.fuentes as { id: string }[]).map(f => f.id).join(", ")}` : null].filter(Boolean).join("\n");
      return [{ role: "user", content: String(h.pregunta ?? "") }, { role: "assistant", content: conclusion || "(sin conclusión)" }];
    });
    // Adjuntos de esta pregunta: texto de documentos e imágenes (fotos, capturas, fotogramas de video, páginas escaneadas)
    const textoPregunta = contexto ? `${pregunta}\n\nContexto adicional: ${contexto}` : pregunta;
    const lista = Array.isArray(adjuntos) ? adjuntos.slice(0, 10) : [];
    let nImg = 0;
    const contenido = lista.length ? [{ type: "input_text", text: `${textoPregunta}\n\n(La pregunta trae ${lista.length} adjunto${lista.length === 1 ? "" : "s"}.)` },
      // deno-lint-ignore no-explicit-any
      ...lista.flatMap((a: any) => [
        { type: "input_text", text: `${a.previo ? "Adjunto de una pregunta anterior de esta conversación" : "Adjunto"} «${String(a.nombre).slice(0, 120)}» (${a.tipo}${a.nota ? `, ${a.nota}` : ""})${a.texto ? `:\n${String(a.texto).slice(0, 15000)}` : ""}` },
        ...(Array.isArray(a.imagenes) ? a.imagenes : []).filter((x: unknown) => typeof x === "string" && x.startsWith("data:image/") && nImg++ < 8)
          .map((x: string) => ({ type: "input_image", image_url: x, detail: a.previo ? "auto" : "high" })),])] : textoPregunta;
    let entrada: unknown[] = [...previos, { role: "user", content: contenido }];
    let anterior: string | null = null, final: unknown = null;
    const consumo: Consumo = { entrada: 0, cache: 0, salida: 0 };
    for (let vuelta = 0; vuelta < vueltas; vuelta++) {
      const cuerpo: Record<string, unknown> = { model: MODELO, instructions: instruccionesFinal, input: entrada, tools: herramientas,
        text: { format: pruebas ? { type: "json_schema", name: "resultado_prueba", schema: ESQUEMA_PRUEBAS, strict: true } : { type: "json_schema", name: "evaluacion_cambio", schema: ESQUEMA, strict: true } } };
      if (anterior) cuerpo.previous_response_id = anterior;
      // modelos de razonamiento (gpt-5.x, o*): esfuerzo bajo para responder a tiempo
      if (/^(gpt-5|o\d)/.test(MODELO)) cuerpo.reasoning = { effort: "low" };
      // última vuelta (por número de vueltas o por tiempo): concluye con lo que ya reunió, sin más consultas
      if (vuelta === vueltas - 1 || Date.now() - t0 > PRESUPUESTO_MS) {
        cuerpo.tool_choice = "none";
        entrada = [...entrada, { role: "user", content: `Ya no hay más tiempo ni consultas disponibles: concluye AHORA con la evidencia reunida. Lo que no alcanzaste a verificar va en ${pruebas ? "informacion_necesaria y en el recorrido como no_verificado" : "preguntas_abiertas"}.` }];
        cuerpo.input = entrada;
      }
      const { ok, status, b } = await responder(cuerpo);
      if (!ok) {
        await registrarUso({ funcion: `asesor_${modo}`, modelo: MODELO, userId: u.id, usuario: nombreDe(u), conversacion, consumo, duracionMs: Date.now() - t0, estado: "error", detalle: { error: b?.error?.message ?? status } });
        return json({ error: mensajeErrorOpenAI(status, b) }, 502);
      }
      anterior = b.id; sumar(consumo, b.usage);
      const llamadas = (b.output ?? []).filter((o: { type: string }) => o.type === "function_call");
      if (!llamadas.length) {
        const texto = textoSalida(b);
        try { final = JSON.parse(texto); } catch { final = { veredicto: "falta_informacion", resumen: texto.slice(0, 2000) }; }
        break;
      }
      // las consultas de una misma vuelta corren en paralelo (ahorra tiempo frente al límite de la función)
      entrada = await Promise.all(llamadas.map(async (c: { name: string; arguments?: string; call_id: string }) => {
        let args: Record<string, unknown> = {};
        try { args = JSON.parse(c.arguments ?? "{}"); } catch { /* argumentos inválidos */ }
        const salida = await ejecutar(c.name, args);
        return { type: "function_call_output", call_id: c.call_id, output: JSON.stringify(salida).slice(0, 30000) };
      }));
    }
    if (!final) final = { veredicto: "falta_informacion", resumen: "El análisis no terminó dentro del límite de consultas; intenta con una pregunta más concreta." };
    if (final && typeof final === "object") { const f = final as Record<string, unknown>; if (pruebas) f.modo = "pruebas"; if (ficha || fichaC) f.ficha = ficha ?? fichaC; }

    const duracion = Date.now() - t0;
    const leidos = Array.isArray((final as Record<string, unknown>)?.evidencia_adjuntos) ? (final as { evidencia_adjuntos: { nombre: string; texto_leido: string; interpretacion: string }[] }).evidencia_adjuntos : [];
    // deno-lint-ignore no-explicit-any
    const adj = (Array.isArray(adjuntos_meta) ? adjuntos_meta.slice(0, 20) : []).map((m: any) => {
      if (m?.destino !== "evidencia") return m;
      const l = leidos.find(x => x.nombre === m.nombre) ?? leidos.find(x => String(x.nombre).includes(String(m.nombre)) || String(m.nombre).includes(String(x.nombre)));
      // deno-lint-ignore no-explicit-any
      const original = lista.find((a: any) => !a.previo && a.nombre === m.nombre)?.texto;
      const texto = [l && `Texto leído: ${l.texto_leido}`, l && `Interpretación: ${l.interpretacion}`, original && `Contenido del archivo:\n${String(original).slice(0, 8000)}`].filter(Boolean).join("\n");
      return { nombre: m.nombre, tipo: m.tipo, destino: "evidencia", texto: texto.slice(0, 12000) || null };
    });
    const { data: fila } = await admin.from("asesor_consultas").insert({ pregunta, modo, adjuntos: adj, conversacion, respuesta: final, modelo: MODELO,
      tokens_entrada: consumo.entrada, tokens_salida: consumo.salida, herramientas: registro, duracion_ms: duracion, user_id: u.id, usuario: nombreDe(u) }).select("id").maybeSingle();
    const costoUsd = await registrarUso({ funcion: `asesor_${modo}`, modelo: MODELO, userId: u.id, usuario: nombreDe(u), conversacion, consultaId: fila?.id ?? null,
      consumo, duracionMs: duracion, detalle: { herramientas: registro.length, adjuntos: lista.length } });
    if (fila?.id) {
      await admin.from("asesor_consultas").update({ costo_usd: costoUsd }).eq("id", fila.id);
      await admin.from("asesor_docs").upsert(docConsulta({ id: fila.id, pregunta, respuesta: final, created_at: new Date().toISOString(), conversacion, adjuntos: adj, modo }));
    }
    return json({ id: fila?.id ?? null, modo, respuesta: final, modelo: MODELO, tokens: { entrada: consumo.entrada, salida: consumo.salida, cache: consumo.cache }, costo_usd: costoUsd, herramientas: registro, duracion_ms: duracion });
  } catch (e) {
    if (e instanceof ErrorHttp) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});

// Valoraciones del equipo (botón de corrección) de unas consultas: { consulta_id: [ { util, comentario, usuario } ] }
async function valoracionesDe(ids: number[]) {
  const out: Record<number, { util: boolean; comentario: string | null; usuario: string | null }[]> = {};
  if (!ids.length) return out;
  const { data } = await admin.from("asesor_valoraciones").select("consulta_id,util,comentario,usuario").in("consulta_id", ids);
  for (const v of data ?? []) (out[v.consulta_id] ??= []).push({ util: v.util, comentario: v.comentario, usuario: v.usuario });
  return out;
}

// Correcciones del equipo parecidas a la pregunta (tipo «correccion»), para que el asesor no repita un error
async function correccionesPara(pregunta: string, modo: string) {
  const { data } = await admin.rpc("asesor_buscar", { q: pregunta.slice(0, 2000), tipos: ["correccion"], lim: 8 });
  const ids = ((data ?? []) as { id: string; meta: { modo?: string } }[]).filter(d => !d.meta?.modo || d.meta.modo === modo).slice(0, 4).map(d => d.id);
  if (!ids.length) return "";
  const { data: docs } = await admin.from("asesor_docs").select("texto").in("id", ids);
  if (!docs?.length) return "";
  return `CORRECCIONES DEL EQUIPO a respuestas anteriores parecidas (las escribió quien usa el asesor después de revisar tu respuesta). Tienen PRIORIDAD sobre tu análisis anterior y sobre lo que infieras: si aplican a esta pregunta, síguelas, verifícalas con las herramientas cuando se pueda y menciona en el análisis que tomaste en cuenta la corrección. Si alguna no aplica, ignórala.
${docs.map((d, i) => `--- Corrección ${i + 1} ---\n${String(d.texto).slice(0, 2500)}`).join("\n")}`;
}

const conversacion0 = (c: unknown) => typeof c === "string" ? c.slice(0, 64) : null;

// «Generar solicitud»: redacta los campos del machote de ePRAC con la conversación; la web arma el Word
// deno-lint-ignore no-explicit-any
async function generarSolicitud(u: any, historial: unknown, ficha: { paises: string[] } | null, conversacion: string | null) {
  exigir(u, "asesor.cambios");
  const turnos = Array.isArray(historial) ? historial.filter(h => h?.respuesta) : [];
  if (!turnos.length) return json({ error: "Todavía no hay respuestas del asesor en esta conversación para armar la solicitud." }, 400);
  const presupuesto = await puedeGastar(u.id);
  if (!presupuesto.ok) return json({ error: presupuesto.motivo }, 402);
  const MODELO = await modeloAsesor(), t0 = Date.now();
  const cuerpo: Record<string, unknown> = { model: MODELO, instructions: INSTRUCCIONES_SOLICITUD,
    input: [{ role: "user", content: `${ficha ? `Países que afecta: ${ficha.paises.join(", ")}\n\n` : ""}Conversación con el asesor de cambios:\n\n${conversacionParaSolicitud(turnos)}` }],
    text: { format: { type: "json_schema", name: "solicitud_cambio", schema: ESQUEMA_SOLICITUD, strict: true } } };
  if (/^(gpt-5|o\d)/.test(MODELO)) cuerpo.reasoning = { effort: "low" };
  const { ok, status, b } = await responder(cuerpo);
  const consumo: Consumo = { entrada: 0, cache: 0, salida: 0 };
  if (ok) sumar(consumo, b.usage);
  await registrarUso({ funcion: "asesor_solicitud", modelo: MODELO, userId: u.id, usuario: nombreDe(u), conversacion, consumo, duracionMs: Date.now() - t0,
    ...(ok ? {} : { estado: "error", detalle: { error: b?.error?.message ?? status } }) });
  if (!ok) return json({ error: mensajeErrorOpenAI(status, b) }, 502);
  let solicitud;
  try { solicitud = JSON.parse(textoSalida(b)); } catch { return json({ error: "No se pudo leer la solicitud que redactó el modelo; intenta de nuevo." }, 502); }
  return json({ solicitud, solicitante: nombreDe(u), fecha: new Date().toLocaleDateString("es-CR", { timeZone: "America/Costa_Rica", day: "2-digit", month: "2-digit", year: "numeric" }) });
}

// Una consulta como documento de la base de conocimiento (tipo «consulta»): así el asesor
// y el agente de voz la encuentran después. asesor/ingestar.mjs la regenera igual.
// deno-lint-ignore no-explicit-any
function docConsulta(c: any) {
  const r = c.respuesta ?? {}, a = r.afecta ?? {}, fecha = String(c.created_at ?? "").slice(0, 10);
  const lista = (xs: unknown) => Array.isArray(xs) ? xs.join(", ") : "";
  const texto = [
    `Consulta al asesor del ${fecha}: ${c.pregunta}`,
    Array.isArray(c.adjuntos) && c.adjuntos.length && `Adjuntos: ${c.adjuntos.map((x: { nombre?: string; tipo?: string; destino?: string }) => `${x.nombre} (${x.tipo}, ${x.destino === "evidencia" ? "evidencia de la consulta" : `guardado en ${x.destino === "oficial" ? "Documentación oficial ePRAC" : "Conocimiento abstracto"}`})`).join(" · ")}`,
    `Veredicto: ${r.veredicto ?? "—"}`, r.resumen && `Resumen: ${r.resumen}`, r.recomendacion && `Recomendación: ${r.recomendacion}`,
    Array.isArray(r.implicaciones) && r.implicaciones.length && `Implicaciones: ${r.implicaciones.map((i: { area?: string; detalle?: string; severidad?: string }) => `${i.area}: ${i.detalle} (${i.severidad})`).join(" · ")}`,
    Array.isArray(r.por_ambiente) && r.por_ambiente.length && `QA vs. producción: ${r.por_ambiente.map((x: { pais?: string; ambiente?: string; impacto?: string; verificado?: boolean }) => `${x.pais} ${x.ambiente}: ${x.impacto}${x.verificado ? "" : " (no verificado)"}`).join(" · ")}`,
    `Afecta · tablas: ${lista(a.tablas) || "—"} · pantallas: ${lista(a.pantallas) || "—"} · procesos: ${lista(a.procesos) || "—"} · clientes: ${lista(a.clientes) || "—"}`,
    Array.isArray(r.solicitudes_relacionadas) && r.solicitudes_relacionadas.length && `Solicitudes relacionadas: ${r.solicitudes_relacionadas.map((s: { titulo?: string; relacion?: string }) => `${s.titulo} (${s.relacion})`).join(" · ")}`,
    Array.isArray(r.preguntas_abiertas) && r.preguntas_abiertas.length && `Preguntas abiertas: ${r.preguntas_abiertas.join(" · ")}`,
    r.analisis && `Análisis:\n${String(r.analisis).slice(0, 6000)}`,
  ].filter(Boolean).join("\n");
  const textoFinal = c.modo === "pruebas" ? `Consulta al asesor del ${fecha}: ${c.pregunta}\n${textoConsultaPruebas(r)}` : texto;
  return { id: `consulta:${c.id}`, tipo: "consulta", ref: String(c.id), titulo: `Consulta al asesor${c.modo === "pruebas" ? " de pruebas" : ""} · ${String(c.pregunta).slice(0, 110)}`, texto: textoFinal,
    meta: { consulta_id: c.id, fecha, veredicto: r.veredicto ?? null, conversacion: c.conversacion ?? null, modo: c.modo ?? "cambios" } };
}
