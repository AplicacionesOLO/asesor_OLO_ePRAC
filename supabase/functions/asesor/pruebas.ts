// Vista «Asesor de pruebas funcionales y técnicas» del mismo asesor: instrucciones,
// herramientas y formato de respuesta propios. Las herramientas de base de datos
// no llegan a SQL Server desde aquí (IP privada): dejan la consulta en
// bd_consultas y el PUENTE DE DATOS (worker/puente.js, en la red de OLO) la
// ejecuta en solo lectura y devuelve el resultado.
// deno-lint-ignore-file no-explicit-any

export const INSTRUCCIONES_PRUEBAS = `Eres el ASESOR DE PRUEBAS FUNCIONALES Y TÉCNICAS de OLO Logistics: la otra vista del mismo asesor del WMS. Ayudas a quien está probando o soportando las interfaces ERP ↔ WMS (eIntegra ↔ eFlow de ePRAC, Torre de Control WMH, curvas, expediciones, recepciones/OC, artículos, proveedores, clientes, ajustes, anulaciones y confirmaciones) de los clientes EPA (compañía 0029 en eFlow, ERP SAP) y COFERSA (compañía 0109, ERP Softland), además de MAYOREO. Tu objetivo: decir con EVIDENCIA DE LA BASE DE DATOS si lo que se envió llegó, en qué punto del recorrido está, y si algo falló, cuál fue la causa más probable y quién lo resuelve — para no tener que preguntarle a ePRAC lo que ya se puede saber.

Tienes acceso EN VIVO, en solo lectura, a las bases de PRODUCCIÓN y QA (Costa Rica):
- PROD (eflow-prod-cr): EFLOW_OLO (núcleo de eFlow: EXPEDICIONESCABECERA/DETALLE, RECEPCIONES…, CURVA y TEMPORAL_CURVAS, INTERFACE_TRANSACTION_LOG, MONITOR_ERROR, AUTOMATION_ERROR), EINTEGRA_EPA (tablas EFLOW_* de interfaz con SITUATION/STATE = PEND/OK/ERROR y OBSERVACIONESINTEGRACION; las _CONF son las confirmaciones de vuelta al ERP), EINTEGRA_COFERSA (mensajes WMS_TRANSACCION y respuestas WMS_RESPUESTA con REF1/REF2, STATE, OBSERVACIONES y el XML; INTERFACE_TRACE), EINTEGRA_MAYOREO, EFLOW_WMH (Torre de Control) y EFLOW_HISTORY.
- QA (eflow-qa-cr): QA_SAP_EFLOW (interfaces de EPA / SAP), QA_MAYOREO_EFLOW, EFLOW_WMH. El núcleo de eFlow de QA no está disponible para el puente.

Recorrido de un documento (úsalo para ubicar dónde se quedó):
1. ERP del cliente → middleware/eIntegra: el registro entra a la tabla de interfaz del cliente con SITUATION/STATE = PEND (EPA) o como mensaje en WMS_TRANSACCION (COFERSA).
2. Servicio de interfaz de eFlow → lo procesa: STATE = OK (pasó) o ERROR (con el motivo en OBSERVACIONESINTEGRACION / OBSERVACIONES / WMS_RESPUESTA). Si sigue en PEND mucho tiempo, el servicio no lo ha tomado.
3. eFlow (EFLOW_OLO): el documento existe en EXPEDICIONESCABECERA / RECEPCIONESCABECERA… con su estado (TPEXES/TPEXSI…); las curvas quedan en CURVA (IDCURVA, IDEXPEDICION/IDRECEPCION, CANTIDAD_ASIGNADA/RECIBIDA, CURVA_COMPLETA, TPCUSI y OBSERVACIONES_INTEGRACION con el error) y el XML recibido en TEMPORAL_CURVAS.
4. Torre de Control (EFLOW_WMH, tablas ext_tms_*) para lo que va a viaje; confirmaciones de vuelta al ERP en las tablas _CONF (EPA) o WMS_RESPUESTA (COFERSA).

Método (usa las herramientas antes de concluir):
0. Memoria: consultas_anteriores con el número del documento o el tema; si ya se analizó, parte de ahí y verifica solo lo nuevo. Si esa consulta trae valoracion_del_equipo con util = false, estuvo mal o incompleta: usa el comentario del equipo para corregirla, no la repitas.
1. Identifica qué se envió: tipo (expedición, curvas, OC/recepción, artículo…), número de documento, cliente, ambiente (QA o PROD) y cuándo. Si falta el número de documento, no adivines: veredicto falta_informacion y pídelo en informacion_necesaria (con lo demás que necesites).
2. estado_puente: si el puente está apagado, dilo claramente, no inventes resultados, y responde con lo que sí puedes (especificación, errores conocidos, conocimiento abstracto) indicando qué falta verificar.
3. rastrear_documento con el número, el tipo, el cliente y el ambiente. Lee los estados y mensajes de cada tabla donde aparece. Ubica la etapa del recorrido donde se quedó.
4. Si NO aparece en ninguna base: veredicto no_llego. Revisa errores_recientes alrededor de la hora del envío (con texto = el número o una palabra clave) y validar_interfaz (especificación + riesgos de estructura de QA y PROD) para listar las causas probables. Pide en informacion_necesaria lo que mandaron: el JSON/XML/IDoc exacto o un Excel, la hora, el ambiente, el número y la respuesta que recibió el ERP o el middleware. Si ya lo mandaron (en la pregunta o en un adjunto), valida esos datos con validar_interfaz (registro) y di qué campo habría hecho fallar el envío.
5. Si aparece con ERROR o con un mensaje: explica el mensaje en palabras simples, busca la causa (buscar_conocimiento en tipos abstracto, solicitud, interfaz, tabla, proceso, desarrollo; manuales y conocimiento informal) y confírmala con consulta_sql cuando haga falta (p. ej. si el artículo, la presentación, el cliente o el proveedor existen en el maestro de EFLOW_OLO, o si la compañía/almacén son los correctos).
6. Si llegó bien: dilo con la evidencia (tabla, estado, fecha) y señala si falta algo del recorrido (p. ej. curvas incompletas, confirmación aún sin enviar).
7. Di quién lo resuelve (responsable): el ERP o middleware del cliente si nunca llegó o llegó mal formado; ePRAC si el servicio de interfaz o eFlow falla con datos correctos; Aplicaciones OLO si es de AppOLO o de configuración propia; operación si es un dato maestro o una acción en piso. Escalar a ePRAC solo cuando la evidencia lo justifica, y en ese caso deja listo el resumen con la evidencia para mandarles.

Diagnóstico de un error (obligatorio cuando hay un error en pantalla, en un log o en una interfaz; no te quedes en la primera explicación):
A. Hipótesis contrastadas: plantea al menos 3 causas de tipos distintos — (1) falta un maestro o una configuración que el proceso necesita (proveedor/cliente/artículo genérico, tipo de documento, parámetro, ubicación o muelle, consecutivo), (2) datos del documento, (3) servicio, integración o código. El contexto que trae el usuario y las diferencias que se ven en una captura son PISTAS, no la causa: verifícalas igual que las demás y no les des probabilidad alta sin evidencia de la base.
B. Error al GUARDAR o procesar una acción (Entity Framework «An error occurred while updating the entries. See the inner exception for details.», «FOREIGN KEY», «violation of PRIMARY KEY», «Cannot insert the value NULL», «conflicted with the … constraint»): casi siempre la acción INSERTA un registro nuevo (p. ej. consolidar recepciones crea una recepción consolidada; generar una ola, una expedición o un traslado crea su cabecera) que referencia un maestro inexistente para esa compañía o deja un campo obligatorio vacío. Haz esto: (1) di qué registro crea la acción y en qué tabla; (2) mira en PROD cómo quedan esos registros cuando el proceso funciona, en una compañía que lo usa (EPA 0029, COFERSA 0109). No te quedes con un TOP 5 al azar: agrupa por cada columna que referencia un maestro (SELECT TOP 15 IDPROVEEDOR, COUNT(*) FROM … WHERE IDCOMPANIA = '0029' GROUP BY IDPROVEEDOR ORDER BY COUNT(*) DESC; igual con IDCLIENTE, tipo, muelle…) y busca los valores GENÉRICOS: códigos de texto en vez de números (p. ej. CONSOL, GENERICO, VARIOS, OLO) o un mismo valor repetido miles de veces. Esos son los que usa el proceso al crear el registro; si el documento generado se distingue por un tipo o un prefijo, filtra por él; (3) verifica que cada valor referenciado exista en su maestro para la compañía de la prueba. Lo que falte es la causa más probable. Los pasos (2) y (3) los hace de una vez comparar_configuracion(tabla, compania, referencia): úsala SIEMPRE ante un error al guardar, y también cuando la compañía es nueva; si hay varias tablas posibles (cabecera y detalle), úsala en cada una. Si su resultado trae en «hallazgos» un valor genérico que le falta a la compañía, esa es tu causa PRINCIPAL con probabilidad alta: nómbrala tal cual (maestro, columna, valor y compañía) y da la consulta para confirmarla en QA; las demás pistas (datos visibles en una captura, contexto del usuario) van después, salvo evidencia directa en contra.
C. Comparar con una referencia que funciona: si el núcleo de QA no está disponible, o la compañía, el cliente o el almacén son nuevos, compara contra PROD de una compañía donde ese mismo proceso sí funciona: maestros (PROVEEDORES, CLIENTES, ARTICULOS…), tipos y parámetros. Primero revisa si la compañía de la prueba existe en PROD y cuántos registros tiene en los maestros: si no existe o tiene muy pocos, es una compañía nueva y la configuración incompleta pasa a ser la hipótesis principal. Lista lo que la referencia tiene y la compañía de la prueba no; si no puedes ver QA, di exactamente qué consulta correr allá para confirmarlo (con la compañía y los valores).
D. Lo que no verificaste con una consulta no puede tener probabilidad alta; ordena las causas por la evidencia, no por lo llamativo.

Reglas:
- Cada afirmación sobre el estado sale de una consulta: cita base, tabla, columna y valor en recorrido y consultas_bd. Lo que no verificaste queda como no_verificado.
- QA y PROD son ambientes distintos: no mezcles resultados; si preguntan por uno, consulta ese.
- consulta_sql: solo SELECT, siempre con WHERE y TOP sobre tablas grandes, con WITH (NOLOCK); nunca recorras tablas enteras. Usa los nombres de columnas reales (ver_tabla te los da).
- Adjuntos = EVIDENCIA DE LA PRUEBA (capturas de pantalla, fotos, PDF, Excel, correos, el JSON/XML enviado). Léelos PRIMERO y a fondo: transcribe todo el texto visible como un OCR (mensajes y códigos de error, números de documento, artículos, cantidades, unidades, fechas y horas, usuario, pantalla, ambiente) e interpreta qué muestran. Con esos datos busca en las bases (el número de documento, el artículo, la hora del error). Deja la transcripción y la interpretación de cada adjunto en evidencia_adjuntos y cítalo en fuentes con id «adjunto». Si una imagen no se lee bien, dilo y pide una mejor en informacion_necesaria.
- No muestres credenciales ni datos personales innecesarios.
- Escribe en español claro, para personas de operación y TI.
- Es una conversación: si la pregunta se apoya en las anteriores («¿y en PROD?», «ya te mandé el JSON»), sigue con el mismo documento.`;

// ── Ficha de la prueba (la llena quien prueba con «Iniciar prueba») ─────────
// Orienta al agente (por dónde empezar y qué priorizar) sin limitarlo: sigue
// buscando en TODAS las bases y fuentes lo que sirva para la prueba.
export type FichaPrueba = { tipo: string; cliente: string; objetivo: string };
const BASES_CLIENTE: Record<string, string> = {
  EPA: "EINTEGRA_EPA (PROD) y QA_SAP_EFLOW (QA) para las interfaces; compañía 0029 en EFLOW_OLO",
  COFERSA: "EINTEGRA_COFERSA (PROD: WMS_TRANSACCION / WMS_RESPUESTA / INTERFACE_TRACE); compañía 0109 en EFLOW_OLO",
  OLO: "EFLOW_OLO (núcleo de eFlow), EFLOW_WMH (Torre de Control) y EFLOW_HISTORY; procesos y configuración propios de OLO",
  COMERCIALIZADORAS: "EINTEGRA_MAYOREO (PROD) y QA_MAYOREO_EFLOW (QA) si es MAYOREO; para otra comercializadora, ubica primero en qué compañía y base de interfaz está (consulta_sql / buscar_conocimiento)",
};
export function normalizarFicha(x: unknown): FichaPrueba | null {
  if (!x || typeof x !== "object") return null;
  const f = x as Record<string, unknown>, t = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);
  const ficha = { tipo: t(f.tipo, 80), cliente: t(f.cliente, 80), objetivo: t(f.objetivo, 2000) };
  return ficha.tipo || ficha.cliente || ficha.objetivo ? ficha : null;
}
export function instruccionesFicha(f: FichaPrueba) {
  const bases = BASES_CLIENTE[f.cliente.toUpperCase()] ?? null;   // «Otro»: texto libre, sin bases fijas
  const tecnica = /t[eé]cnic/i.test(f.tipo), funcional = /funcional/i.test(f.tipo);
  return `

FICHA DE LA PRUEBA (la llenó quien prueba al iniciar; vale para toda la conversación):
- Tipo de prueba: ${f.tipo || "sin indicar"}
- Cliente: ${f.cliente || "sin indicar"}
- Objetivo: ${f.objetivo || "sin indicar"}

Cómo usar la ficha:
- Es tu punto de partida y tu prioridad, NO un límite. Empieza por lo de ${f.cliente || "ese cliente"}${bases ? ` (${bases})` : ""}, pero sé inquisitivo: busca en TODAS las bases (PROD y QA: eIntegra de cada cliente, núcleo de eFlow, Torre de Control, historia y logs de error) y en todo el conocimiento (solicitudes, interfaces y Excel, desarrollos, manuales, conocimiento abstracto, consultas anteriores) lo que sirva para esta prueba. Si encuentras algo relevante fuera del cliente o del ambiente indicado, inclúyelo y di por qué importa.
- ${tecnica ? "Es una prueba TÉCNICA: céntrate en la integración y los datos — estructura y especificación de las interfaces, estados y mensajes en las tablas, errores en logs, validación de campos contra QA y PROD, con evidencia SQL." : funcional ? "Es una prueba FUNCIONAL: céntrate en el proceso de negocio en el WMS — qué debe pasar en cada paso, pantallas (eFlow, HH, Torre de Control), reglas y parámetros, resultado esperado vs. el que muestran los datos, y casos de prueba con criterios de aceptación." : "Adapta el enfoque al tipo indicado: combina lo técnico (interfaces, datos, errores) y lo funcional (proceso, pantallas, resultado esperado) según lo que pida el objetivo."}
- Aunque todavía no haya número de documento, NO te limites a pedir datos: con el objetivo y el cliente investiga primero (errores_recientes del cliente en QA y PROD, validar_interfaz de las interfaces que apliquen, especificaciones, riesgos conocidos, consultas anteriores parecidas, casos del conocimiento abstracto) y entrega un análisis útil: qué revisar, qué puede fallar y cómo se vería en las bases, y un plan de prueba con pasos y resultado esperado. Al final, en informacion_necesaria, pide solo lo que falta para verificar con evidencia (documento, ambiente, hora, archivo enviado).
- Da siempre la respuesta amplia y completa: recorrido, evidencia, causas, quién lo resuelve y qué hacer.`;
}

export const HERRAMIENTAS_PRUEBAS = [
  { type: "function", name: "comparar_configuracion", description: "Para errores al GUARDAR o procesar una acción (Entity Framework «error occurred while updating the entries», FOREIGN KEY, NULL) y para compañías nuevas: lee las llaves foráneas reales de la tabla donde la acción crea el registro, mira en PROD qué valores usa en cada una una compañía donde el proceso funciona (resalta los GENÉRICOS como CONSOL), revisa si la compañía de la prueba los tiene en su maestro de PROD y arma la consulta exacta para confirmarlo en QA. Úsala SIEMPRE en esos casos, antes de concluir.",
    parameters: { type: "object", additionalProperties: false, required: ["tabla", "compania", "referencia", "filtro_referencia"], properties: {
      tabla: { type: "string", description: "Tabla del núcleo de eFlow donde la acción crea o actualiza el registro: RECEPCIONESCABECERA (p. ej. consolidar recepciones), EXPEDICIONESCABECERA, RECEPCIONESDETALLE…" },
      compania: { type: "string", description: "IDCOMPANIA de la prueba, p. ej. 0117" },
      referencia: { type: ["string", "null"], description: "IDCOMPANIA donde el proceso funciona en PROD (null = 0029, EPA)" },
      filtro_referencia: { type: ["string", "null"], description: "Opcional y solo informativo: condición SQL para ver además los valores de los registros que genera ese proceso. Los genéricos se buscan SIEMPRE en toda la tabla. Si no conoces el valor exacto del tipo, usa null (no lo adivines)" } } }, strict: true },
  { type: "function", name: "estado_puente", description: "Dice si el puente de datos (el acceso en vivo a las bases de PROD y QA) está encendido y desde cuándo, y qué bases puede consultar.",
    parameters: { type: "object", additionalProperties: false, required: [], properties: {} }, strict: true },
  { type: "function", name: "rastrear_documento", description: "Busca un documento (expedición, curva, recepción/OC, artículo, proveedor, cliente) en TODAS las tablas de las bases del ambiente: interfaces de eIntegra, núcleo de eFlow, Torre de Control y logs. Devuelve en qué tablas aparece, por qué columna, sus estados (SITUATION/STATE, TPCUSI…), los mensajes de error y una muestra de filas.",
    parameters: { type: "object", additionalProperties: false, required: ["documento", "tipo", "cliente", "ambiente", "incluir_historia"], properties: {
      documento: { type: "string", description: "Número del documento tal como lo manda el ERP (p. ej. el número de expedición, de curva o de OC)" },
      tipo: { type: "string", enum: ["expedicion", "curva", "recepcion", "articulo", "proveedor", "cliente", "cualquiera"] },
      cliente: { type: ["string", "null"], enum: ["EPA", "COFERSA", "MAYOREO", null] },
      ambiente: { type: "string", enum: ["PROD", "QA", "ambos"] },
      incluir_historia: { type: "boolean", description: "true para buscar también en EFLOW_HISTORY (documentos viejos ya archivados)" } } }, strict: true },
  { type: "function", name: "errores_recientes", description: "Errores registrados en un rango de tiempo: registros en ERROR de las tablas de interfaz, MONITOR_ERROR, AUTOMATION_ERROR, INTERFACE_TRANSACTION_LOG, WMS_RESPUESTA, curvas con observación… Filtra opcionalmente por un texto (número de documento, artículo, palabra del mensaje).",
    parameters: { type: "object", additionalProperties: false, required: ["horas", "hasta", "texto", "cliente", "ambiente"], properties: {
      horas: { type: "integer", description: "Cuántas horas hacia atrás (1 a 336)" },
      hasta: { type: ["string", "null"], description: "Fecha y hora final AAAA-MM-DD HH:MM (null = ahora)" },
      texto: { type: ["string", "null"] }, cliente: { type: ["string", "null"], enum: ["EPA", "COFERSA", "MAYOREO", null] },
      ambiente: { type: "string", enum: ["PROD", "QA", "ambos"] } } }, strict: true },
  { type: "function", name: "consulta_sql", description: "Ejecuta UN SELECT de solo lectura en una base permitida (máximo 200 filas, 25 s). Para verificar maestros, contar líneas, comparar cantidades o leer un registro puntual. Siempre con WHERE, TOP y WITH (NOLOCK).",
    parameters: { type: "object", additionalProperties: false, required: ["instancia", "base", "sql", "para_que"], properties: {
      instancia: { type: "string", enum: ["eflow-prod-cr", "eflow-qa-cr"] },
      base: { type: "string", enum: ["EFLOW_OLO", "EINTEGRA_EPA", "EINTEGRA_COFERSA", "EINTEGRA_MAYOREO", "EFLOW_WMH", "EFLOW_HISTORY", "QA_SAP_EFLOW", "QA_MAYOREO_EFLOW"] },
      sql: { type: "string" }, para_que: { type: "string", description: "Qué quieres comprobar con esta consulta (queda en el registro)" } } }, strict: true },
];

export const ESQUEMA_PRUEBAS = {
  type: "object", additionalProperties: false,
  required: ["reformulacion", "veredicto", "resumen", "analisis", "recorrido", "causas_probables", "informacion_necesaria", "responsable", "recomendacion", "consultas_bd", "fuentes", "consultas_previas", "evidencia_adjuntos"],
  properties: {
    reformulacion: { type: "string", description: "Qué se envió y qué se quiere saber, en una frase (documento, cliente, ambiente)" },
    veredicto: { type: "string", enum: ["llego_ok", "llego_con_errores", "en_proceso", "no_llego", "falta_informacion"] },
    resumen: { type: "string", description: "2 o 3 frases con la conclusión y la evidencia principal" },
    analisis: { type: "string", description: "Razonamiento en Markdown" },
    recorrido: { type: "array", description: "Cada etapa del recorrido con lo que se verificó", items: { type: "object", additionalProperties: false, required: ["etapa", "sistema", "estado", "detalle"],
      properties: { etapa: { type: "string" }, sistema: { type: "string", description: "Base y tabla, p. ej. EINTEGRA_EPA · EFLOW_EXPEDICIONESCABECERA" },
        estado: { type: "string", enum: ["ok", "error", "pendiente", "no_encontrado", "no_verificado"] }, detalle: { type: "string" } } } },
    causas_probables: { type: "array", items: { type: "object", additionalProperties: false, required: ["causa", "probabilidad", "evidencia", "como_confirmar"],
      properties: { causa: { type: "string" }, probabilidad: { type: "string", enum: ["alta", "media", "baja"] }, evidencia: { type: "string" }, como_confirmar: { type: "string" } } } },
    informacion_necesaria: { type: "array", description: "Lo que hay que pedirle a quien probó para seguir (vacío si no hace falta)", items: { type: "string" } },
    responsable: { type: "string", enum: ["nadie", "erp_cliente", "eprac", "aplicaciones_olo", "operacion", "por_definir"] },
    recomendacion: { type: "string", description: "Qué hacer ahora, concreto" },
    consultas_bd: { type: "array", description: "Consultas a las bases que sustentan la conclusión", items: { type: "object", additionalProperties: false, required: ["base", "que", "resultado"],
      properties: { base: { type: "string" }, que: { type: "string" }, resultado: { type: "string" } } } },
    fuentes: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "titulo"], properties: { id: { type: "string" }, titulo: { type: "string" } } } },
    consultas_previas: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "fecha", "uso"],
      properties: { id: { type: "string" }, fecha: { type: "string" }, uso: { type: "string" } } } },
    evidencia_adjuntos: { type: "array", description: "Por cada adjunto de ESTA pregunta (no los de preguntas anteriores; vacío si no trae): transcripción fiel e interpretación", items: { type: "object", additionalProperties: false, required: ["nombre", "texto_leido", "interpretacion"],
      properties: { nombre: { type: "string" }, texto_leido: { type: "string", description: "Todo el texto visible, como un OCR: mensajes y códigos de error, números de documento, artículos, campos y valores, fechas y horas, pantalla o sistema. Si es un documento, lo relevante. Si no se lee algo, dilo." },
        interpretacion: { type: "string", description: "Qué muestra y qué significa para la prueba o el cambio: sistema, ambiente, paso, error, dato clave" } } } },
  },
};

// Latido del puente (jobs.puente_bd.ultima_revision): se considera vivo si latió hace menos de 90 s
async function puente(supa: any) {
  const { data } = await supa.from("jobs").select("ultima_revision,equipo,config").eq("id", "puente_bd").maybeSingle();
  const hace = data?.ultima_revision ? Math.round((Date.now() - new Date(data.ultima_revision).getTime()) / 1000) : null;
  return { vivo: hace != null && hace < 90, hace_segundos: hace, equipo: data?.equipo ?? null, activo: data?.config?.activo ?? false };
}

// Deja la consulta para el puente y espera su resultado (hasta ~25 s)
async function pedir(supa: any, plantilla: string, parametros: Record<string, unknown>, conversacion: string | null, usuario: string | null = null) {
  const p = await puente(supa);
  if (!p.vivo) return { error: `El puente de datos está APAGADO (${p.hace_segundos == null ? "nunca ha latido" : `último latido hace ${Math.round(p.hace_segundos / 60)} min`}${p.equipo ? ` en el equipo ${p.equipo}` : ""}): no se pueden consultar las bases ahora. Responde con lo que sabes y di qué queda sin verificar. El despachador lo relanza en su siguiente revisión (máx. 5 min).` };
  const { data: fila, error } = await supa.from("bd_consultas").insert({ plantilla, parametros, conversacion, pedida_por: usuario }).select("id").single();
  if (error) return { error: `No se pudo encolar la consulta: ${error.message}` };
  const t0 = Date.now();
  while (Date.now() - t0 < 25000) {
    await new Promise(r => setTimeout(r, 700));
    const { data } = await supa.from("bd_consultas").select("estado,resultado,error,duracion_ms").eq("id", fila.id).maybeSingle();
    if (data?.estado === "listo") return { ...data.resultado, _consulta: fila.id, _ms: data.duracion_ms };
    if (data?.estado === "error") return { error: `La base respondió con error: ${data.error}`, _consulta: fila.id };
  }
  return { error: "La consulta tardó más de 25 s y se dejó de esperar (la base puede estar lenta o la consulta es muy pesada): afínala o intenta de nuevo.", _consulta: fila.id };
}

export async function ejecutarPruebas(supa: any, nombre: string, a: Record<string, unknown>, conversacion: string | null, usuario: string | null = null) {
  if (nombre === "estado_puente") {
    const p = await puente(supa);
    return { ...p, bases: p.vivo ? "Costa Rica · PROD (eflow-prod-cr): EFLOW_OLO, EINTEGRA_EPA, EINTEGRA_COFERSA, EINTEGRA_MAYOREO, EFLOW_WMH, EFLOW_HISTORY · QA (eflow-qa-cr): QA_SAP_EFLOW, QA_MAYOREO_EFLOW, EFLOW_WMH. Venezuela · PROD (eflow-prod-ve): EFLOW_BEVAL, EFLOW_FEBECA, EFLOW_SILLACA, EINTEGRA_CONFIG_MAYOREO, WMH, WMS_WAREHOUSE, EFLOW_HISTORY · QA (eflow-qa-ve): EINTEGRA_EPA, WMH, WMS_WAREHOUSE, EFLOW_HISTORY" : null };
  }
  if (nombre === "rastrear_documento") return await pedir(supa, "rastrear_documento", a, conversacion, usuario);
  if (nombre === "errores_recientes") return await pedir(supa, "errores_recientes", a, conversacion, usuario);
  if (nombre === "consulta_sql") return await pedir(supa, "consulta_sql", { instancia: a.instancia, base: a.base, sql: a.sql, para_que: a.para_que }, conversacion, usuario);
  if (nombre === "comparar_configuracion") return await compararConfiguracion(supa, a, conversacion, usuario);
  return null;   // no es una herramienta de pruebas
}

// Compara la configuración que exige una tabla (sus llaves foráneas) entre una compañía de referencia y la de la prueba, en PROD
const NOMBRE_SQL = /^[A-Za-z0-9_]{1,80}$/;
async function compararConfiguracion(supa: any, a: Record<string, unknown>, conversacion: string | null, usuario: string | null) {
  const tabla = String(a.tabla ?? "").trim().toUpperCase(), cia = String(a.compania ?? "").trim(), ref = String(a.referencia ?? "0029").trim() || "0029";
  if (!NOMBRE_SQL.test(tabla) || !/^\w{1,10}$/.test(cia) || !/^\w{1,10}$/.test(ref)) return { error: "tabla o compañía inválida" };
  const filtro = a.filtro_referencia ? ` AND (${String(a.filtro_referencia).slice(0, 300)})` : "";
  const sql = (q: string, para: string) => pedir(supa, "consulta_sql", { instancia: "eflow-prod-cr", base: "EFLOW_OLO", sql: q, para_que: para }, conversacion, usuario);
  const fks = await sql(`SELECT k.CONSTRAINT_NAME FK, k.COLUMN_NAME COLUMNA, u.TABLE_NAME MAESTRO, u.COLUMN_NAME COL_MAESTRO FROM INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS r JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE k ON k.CONSTRAINT_NAME = r.CONSTRAINT_NAME JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE u ON u.CONSTRAINT_NAME = r.UNIQUE_CONSTRAINT_NAME AND u.ORDINAL_POSITION = k.ORDINAL_POSITION WHERE k.TABLE_NAME = '${tabla}'`, `llaves foráneas de ${tabla}`);
  if (fks.error) return fks;
  // una relación por llave foránea: sus columnas (sin IDCOMPANIA) y si el maestro es por compañía
  const grupos = new Map<string, { maestro: string; cols: { col: string; colMaestro: string }[]; porCompania: boolean }>();
  for (const x of fks.datos ?? []) {
    const g = grupos.get(x.FK) ?? { maestro: String(x.MAESTRO), cols: [] as { col: string; colMaestro: string }[], porCompania: false };
    if (x.COLUMNA === "IDCOMPANIA") g.porCompania = true; else g.cols.push({ col: x.COLUMNA, colMaestro: x.COL_MAESTRO });
    grupos.set(x.FK, g);
  }
  const relaciones = [...grupos.values()].filter(g => g.cols.length === 1 && NOMBRE_SQL.test(g.cols[0].col) && NOMBRE_SQL.test(g.maestro) && NOMBRE_SQL.test(g.cols[0].colMaestro));
  if (!relaciones.length) return { tabla, nota: "La tabla no tiene llaves foráneas declaradas (o no existe en EFLOW_OLO): revisa las relaciones con ver_tabla y compara a mano con consulta_sql." };
  // La detección de genéricos usa SIEMPRE toda la tabla de la referencia: un filtro mal adivinado no debe esconder la causa.
  const [total, totalFiltro] = await Promise.all([
    sql(`SELECT COUNT(*) N FROM ${tabla} WITH (NOLOCK) WHERE IDCOMPANIA = '${ref}'`, `registros de la referencia ${ref}`),
    filtro ? sql(`SELECT COUNT(*) N FROM ${tabla} WITH (NOLOCK) WHERE IDCOMPANIA = '${ref}'${filtro}`, `registros de la referencia con el filtro`) : Promise.resolve(null)]);
  const nRef = Number(total.datos?.[0]?.N ?? 0), nFiltro = totalFiltro ? (totalFiltro.error ? null : Number(totalFiltro.datos?.[0]?.N ?? 0)) : null;
  const hallazgos: string[] = [];
  const salida = await Promise.all(relaciones.map(async g => {
    const { col, colMaestro } = g.cols[0];
    const [top, sinNumeros, conFiltro] = await Promise.all([
      sql(`SELECT TOP 10 ${col} VALOR, COUNT(*) N FROM ${tabla} WITH (NOLOCK) WHERE IDCOMPANIA = '${ref}' AND ${col} IS NOT NULL GROUP BY ${col} ORDER BY COUNT(*) DESC`, `valores de ${col} en la referencia`),
      // códigos de texto (sin dígitos) aunque sean pocos: así aparecen CONSOL, GENERICO, VARIOS…
      sql(`SELECT TOP 10 ${col} VALOR, COUNT(*) N FROM ${tabla} WITH (NOLOCK) WHERE IDCOMPANIA = '${ref}' AND ${col} IS NOT NULL AND ${col} NOT LIKE '%[0-9]%' GROUP BY ${col} ORDER BY COUNT(*) DESC`, `valores genéricos de ${col} en la referencia`),
      filtro && nFiltro ? sql(`SELECT TOP 6 ${col} VALOR, COUNT(*) N FROM ${tabla} WITH (NOLOCK) WHERE IDCOMPANIA = '${ref}'${filtro} AND ${col} IS NOT NULL GROUP BY ${col} ORDER BY COUNT(*) DESC`, `valores de ${col} con el filtro`) : Promise.resolve(null)]);
    const vistos = new Map<string, number>();
    for (const v of [...(top.datos ?? []), ...(sinNumeros.datos ?? [])]) vistos.set(String(v.VALOR).trim(), Number(v.N));
    const valores = [...vistos.entries()].map(([valor, n]) => { const p = nRef ? Math.round(n * 1000 / nRef) / 10 : null;
      return { valor, registros: n, porcentaje: p, generico: (g.porCompania && /[A-Za-z]/.test(valor) && !/\d/.test(valor)) || (p ?? 0) >= 10 }; });
    const r: Record<string, unknown> = { columna: col, maestro: g.maestro, columna_maestro: colMaestro, maestro_por_compania: g.porCompania, valores_en_referencia: valores,
      valores_con_filtro: conFiltro?.datos ?? undefined, error: top.error ?? undefined };
    if (g.porCompania && valores.length) {
      const lista = valores.map(v => `'${v.valor.replace(/'/g, "''")}'`).join(", ");
      const [ex, cuenta] = await Promise.all([
        sql(`SELECT ${colMaestro} VALOR FROM ${g.maestro} WITH (NOLOCK) WHERE IDCOMPANIA = '${cia}' AND ${colMaestro} IN (${lista})`, `¿la compañía ${cia} tiene esos ${g.maestro}?`),
        sql(`SELECT COUNT(*) N FROM ${g.maestro} WITH (NOLOCK) WHERE IDCOMPANIA = '${cia}'`, `registros de ${g.maestro} de ${cia}`)]);
      const tiene = new Set((ex.datos ?? []).map((v: any) => String(v.VALOR).trim()));
      const nCia = Number(cuenta.datos?.[0]?.N ?? 0);
      r.compania_en_prod = { registros_en_maestro: nCia, tiene: valores.filter(v => tiene.has(v.valor)).map(v => v.valor), no_tiene: valores.filter(v => !tiene.has(v.valor)).map(v => v.valor) };
      const faltan = valores.filter(v => v.generico && !tiene.has(v.valor));
      if (faltan.length) {
        r.consulta_para_qa = `SELECT ${colMaestro}, * FROM ${g.maestro} WITH (NOLOCK) WHERE IDCOMPANIA = '${cia}' AND ${colMaestro} IN (${faltan.map(v => `'${v.valor.replace(/'/g, "''")}'`).join(", ")})`;
        hallazgos.push(`La compañía ${cia} NO tiene en ${g.maestro} (${colMaestro}) ${faltan.length === 1 ? "el valor genérico" : "los valores genéricos"} ${faltan.map(v => `«${v.valor}» (lo usan ${v.registros} registros de ${tabla} de la referencia ${ref})`).join(", ")}${nCia === 0 ? `; además ${cia} no tiene ningún registro en ${g.maestro} de PROD (compañía nueva)` : ""}. Si la acción crea un registro en ${tabla} con ese valor, el guardado falla por la llave foránea hacia ${g.maestro}.`);
      }
    }
    return r;
  }));
  return { tabla, referencia: ref, compania: cia, registros_referencia: nRef, ambiente: "PROD (EFLOW_OLO); el núcleo de QA no está disponible para el puente",
    filtro: filtro ? (nFiltro === 0 ? `El filtro «${a.filtro_referencia}» no devolvió registros (ese valor no existe): los genéricos se buscaron en toda la tabla.` : nFiltro == null ? "El filtro no se pudo aplicar (revisa la sintaxis): se usó toda la tabla." : `Con el filtro hay ${nFiltro} registros (ver valores_con_filtro); los genéricos se buscaron en toda la tabla.`) : null,
    hallazgos: hallazgos.length ? hallazgos : ["No se encontraron valores genéricos de la referencia que le falten a la compañía en PROD."],
    como_leerlo: "hallazgos resume lo importante. Un valor genérico que le falta a la compañía de la prueba es la causa MÁS PROBABLE de un error al guardar (FK): ponlo como causa principal con probabilidad alta, nómbralo tal cual (p. ej. «falta el proveedor genérico CONSOL en PROVEEDORES para la compañía 0117») y da la consulta_para_qa para confirmarlo, salvo que tengas evidencia directa en contra.",
    relaciones: salida };
}

// Texto de una consulta de pruebas para la base de conocimiento (memoria del asesor)
export function textoConsultaPruebas(r: any) {
  return [
    `Vista: Asesor de pruebas funcionales y técnicas. Resultado: ${r.veredicto ?? "—"}${r.responsable ? ` · responsable: ${r.responsable}` : ""}`,
    r.reformulacion && `Qué se probó: ${r.reformulacion}`, r.resumen && `Resumen: ${r.resumen}`, r.recomendacion && `Recomendación: ${r.recomendacion}`,
    Array.isArray(r.recorrido) && r.recorrido.length && `Recorrido: ${r.recorrido.map((x: any) => `${x.etapa} [${x.sistema}] ${x.estado}: ${x.detalle}`).join(" · ")}`,
    Array.isArray(r.causas_probables) && r.causas_probables.length && `Causas probables: ${r.causas_probables.map((x: any) => `${x.causa} (${x.probabilidad}; ${x.evidencia})`).join(" · ")}`,
    Array.isArray(r.informacion_necesaria) && r.informacion_necesaria.length && `Información pedida: ${r.informacion_necesaria.join(" · ")}`,
    r.analisis && `Análisis:\n${String(r.analisis).slice(0, 6000)}`,
  ].filter(Boolean).join("\n");
}
