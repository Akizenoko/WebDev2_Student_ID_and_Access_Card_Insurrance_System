import 'dotenv/config';
import pg from 'pg';

const { Pool } = pg;

const dbUrl = process.env.DATABASE_URL || '';
const sslDisabled =
  process.env.DB_SSL === 'false' || process.env.PGSSLMODE === 'disable';
const urlRequiresSsl =
  /[?&]sslmode=(require|verify-ca|verify-full)\b/i.test(dbUrl) ||
  /\.render\.com\b/i.test(dbUrl);
const sslEnabled =
  !sslDisabled &&
  (process.env.DB_SSL === 'true' ||
    process.env.PGSSLMODE === 'require' ||
    urlRequiresSsl);

const poolConfig = dbUrl
  ? { connectionString: dbUrl }
  : {
      host: process.env.DB_HOST || process.env.PGHOST,
      port: process.env.DB_PORT
        ? Number(process.env.DB_PORT)
        : process.env.PGPORT
          ? Number(process.env.PGPORT)
          : undefined,
      user: process.env.DB_USER || process.env.PGUSER,
      password: process.env.DB_PASSWORD || process.env.PGPASSWORD,
      database: process.env.DB_NAME || process.env.PGDATABASE,
    };

if (sslEnabled) {
  poolConfig.ssl = {
    rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED === 'true',
  };
}

const pool = new Pool(poolConfig);

export default pool;