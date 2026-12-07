const { Pool } = require('pg');

// En Railway llega DATABASE_URL; en local se usan DB_HOST, DB_USER...
const config = process.env.DATABASE_URL
  ? { connectionString: process.env.DATABASE_URL }
  : {
      host: process.env.DB_HOST || 'db',
      port: Number(process.env.DB_PORT) || 5432,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
    };
// TLS valida certificados por defecto. Solo permitir certificados privados si se habilita expresamente.
if (process.env.DB_SSL === '1') config.ssl = { rejectUnauthorized: process.env.DB_SSL_ALLOW_SELF_SIGNED !== '1' };
config.max = Number(process.env.DB_POOL_MAX) || 10;
config.statement_timeout = 15000;        // ninguna consulta puede quedarse colgada mas de 15 s
config.idle_in_transaction_session_timeout = 15000;

const pool = new Pool(config);
pool.on('error', (err) => console.error('Error inesperado en el pool de PostgreSQL', err.message));

module.exports = { query: (text, params) => pool.query(text, params), pool };
