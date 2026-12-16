// worker/despachador.js — lo ejecuta la tarea de Windows «Asesor OLO ePRAC -
// Despachador» cada 5 minutos en un equipo de la red de OLO.
// Lee los jobs «equipo» y su configuración desde Supabase (jobs, editable en
// Monitor › Jobs), corre los que tocan según su frecuencia, por condición (hay
// trabajo pendiente) o pedidos con «Ejecutar ahora», y registra cada corrida en
// job_runs. Si el puente de datos dejó de latir, lo vuelve a levantar.
// Los comandos están en ESTE archivo (lista blanca): la base solo los activa.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const { RAIZ, api } = require('./comun.js');

const LOCK = path.join(__dirname, '.despachador.lock');
const LOG = path.join(__dirname, 'despachador.log');
const log = m => { const l = `[${new Date().toISOString()}] ${m}`; console.log(l); try { fs.appendFileSync(LOG, l + '\n'); } catch { /* sin log */ } };

// Qué comando corre cada job (lista blanca)
const JOBS = {
  eprac_docs: () => [path.join(__dirname, 'ingestar.mjs'), '--solo-si-pendientes'],
};
// Jobs que no van por reloj sino por condición: corren en cada revisión en que haya trabajo
const CONDICION = {
  eprac_docs: async () => (await api('GET', 'eprac_cargas?select=id&estado=in.(pendiente,procesando)&limit=1')).length > 0,
};

function correr(args, timeoutMin) {
  return new Promise(resolve => {
    const p = spawn(process.execPath, args, { cwd: RAIZ, windowsHide: true });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { err += d; });
    const t = setTimeout(() => { p.kill(); err += `\ntiempo agotado (${timeoutMin} min)`; }, timeoutMin * 60000);
    p.on('close', code => { clearTimeout(t); resolve({ code, out, err }); });
  });
}

(async () => {
  // una corrida a la vez (una larga no se solapa con la siguiente revisión)
  if (fs.existsSync(LOCK) && Date.now() - fs.statSync(LOCK).mtimeMs < 2 * 3600000) { log('otra corrida en curso: se omite esta revisión'); return; }
  fs.writeFileSync(LOCK, String(process.pid));
  const t0 = new Date();
  try {
    const { toca } = await import(pathToFileURL(path.join(RAIZ, 'web', 'src', 'lib', 'frecuencia.js')).href);
    const jobs = await api('GET', 'jobs?select=*&motor=eq.equipo&order=orden');
    let corridos = 0;
    for (const j of jobs) {
      if (j.id === 'despachador' || !JOBS[j.id]) continue;
      const cfg = j.config || {};
      const manual = j.ejecutar_ahora;
      const porCondicion = CONDICION[j.id] ? cfg.activo && await CONDICION[j.id]() : null;
      if (porCondicion === null && !j.ultima_ejecucion && !manual) { await api('PATCH', `jobs?id=eq.${j.id}`, { ultima_ejecucion: t0.toISOString() }, 'return=minimal'); continue; }
      if (!manual && (porCondicion === null ? !(cfg.activo && toca(cfg.frecuencia, new Date(j.ultima_ejecucion), t0)) : !porCondicion)) continue;

      const inicio = new Date();
      log(`${j.id}: inicia (${manual ? 'manual' : porCondicion ? 'condición' : 'programado'})`);
      await api('PATCH', `jobs?id=eq.${j.id}`, { ejecutar_ahora: false, ultima_ejecucion: inicio.toISOString(), equipo: os.hostname() }, 'return=minimal');
      const res = await correr(JOBS[j.id](cfg), cfg.timeout_min || 30);
      const fin = new Date();
      const linea = res.out.split('\n').find(l => l.startsWith('RESULTADO_JOB '));
      let r = {};
      try { r = linea ? JSON.parse(linea.slice(14)) : {}; } catch { /* sin resultado legible */ }
      const ok = res.code === 0;
      await api('POST', 'job_runs', {
        job_id: j.id, inicio: inicio.toISOString(), fin: fin.toISOString(), duracion_ms: fin - inicio, estado: ok ? 'ok' : 'error',
        disparo: manual ? 'manual' : porCondicion ? 'condicion' : 'programado', costo_usd: r.costo_usd || 0, detalle: r.detalle || null,
        mensaje: ok ? (r.mensaje || res.out.trim().split('\n').slice(-1)[0] || 'ok').slice(0, 500) : (res.err || res.out).trim().split('\n').slice(-3).join(' ').slice(0, 500),
      }, 'return=minimal');
      log(`${j.id}: ${ok ? 'ok' : 'error'} en ${((fin - inicio) / 1000).toFixed(0)} s`);
      corridos++;
    }
    // Puente de datos: proceso permanente; si dejó de latir (o lo piden), se relanza
    const [puente] = await api('GET', 'jobs?select=*&id=eq.puente_bd');
    if (puente?.ejecutar_ahora || (puente?.config?.activo && (!puente.ultima_revision || Date.now() - new Date(puente.ultima_revision).getTime() > 90000))) {
      const hijo = spawn(process.execPath, [path.join(__dirname, 'puente.js')], { cwd: RAIZ, windowsHide: true, detached: true, stdio: 'ignore' });
      hijo.unref();
      const ahora = new Date().toISOString();
      await api('PATCH', 'jobs?id=eq.puente_bd', { ejecutar_ahora: false, ultima_ejecucion: ahora }, 'return=minimal');
      await api('POST', 'job_runs', { job_id: 'puente_bd', estado: 'ok', disparo: puente.ejecutar_ahora ? 'manual' : 'condicion', inicio: ahora, fin: ahora, duracion_ms: 0,
        mensaje: `Relanzado en ${os.hostname()} (pid ${hijo.pid}); último latido: ${puente.ultima_revision || 'nunca'}` }, 'return=minimal');
      log(`puente_bd: sin latido desde ${puente.ultima_revision || 'nunca'}; se relanzó (pid ${hijo.pid})`);
    }
    // latido del despachador y su corrida (se conserva 3 días: corre 288 veces al día)
    const fin = new Date();
    await api('PATCH', 'jobs?id=eq.despachador', { ultima_revision: fin.toISOString(), ultima_ejecucion: t0.toISOString(), equipo: os.hostname() }, 'return=minimal');
    await api('POST', 'job_runs', { job_id: 'despachador', inicio: t0.toISOString(), fin: fin.toISOString(), duracion_ms: fin - t0, estado: 'ok', disparo: 'programado', mensaje: corridos ? `ejecutó ${corridos} job(s)` : 'nada pendiente' }, 'return=minimal');
    await api('DELETE', `job_runs?job_id=eq.despachador&inicio=lt.${new Date(Date.now() - 3 * 86400000).toISOString()}`, null, 'return=minimal');
  } catch (e) {
    log(`ERROR: ${e.message}`);
    process.exitCode = 1;
  } finally { fs.rmSync(LOCK, { force: true }); }
})();
