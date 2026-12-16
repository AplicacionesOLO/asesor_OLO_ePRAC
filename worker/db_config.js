// worker/db_config.js — configuración mssql de las instancias SQL Server.
// Las credenciales viven SOLO en ../.env; este archivo solo arma los objetos.
const fs = require('fs');
const path = require('path');

const env = {};
fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split('\n').forEach(line => {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m && !line.trim().startsWith('#')) env[m[1]] = m[2];
});

function inst(label, prefix) {
  const cfg = {
    label,
    server: env[`${prefix}_HOST`],
    user: env[`${prefix}_USER`],
    password: env[`${prefix}_PASS`],
    database: env[`${prefix}_DB`] || 'master',
    connectionTimeout: 15000,
    requestTimeout: 60000,
    options: { encrypt: false, trustServerCertificate: true },
  };
  if (env[`${prefix}_PORT`]) cfg.port = parseInt(env[`${prefix}_PORT`], 10);
  return cfg;
}

module.exports = {
  'eflow-qa-cr':    inst('EFLOW QA (Costa Rica)',    'EFLOW_QA_CR'),
  'eflow-prod-cr':  inst('EFLOW PROD (Costa Rica)',  'EFLOW_PROD_CR'),
  'eflow-qa-ve':    inst('EFLOW QA (Venezuela)',     'EFLOW_QA_VE'),
  'eflow-prod-ve':  inst('EFLOW PROD (Venezuela)',   'EFLOW_PROD_VE'),
  'softland-qa-cr': inst('SOFTLAND QA (Costa Rica)', 'SOFTLAND_QA_CR'),
  'softland-qa-ve': inst('SOFTLAND QA (Venezuela)',  'SOFTLAND_QA_VE'),
};
