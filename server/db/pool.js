import 'dotenv/config';
import pg from 'pg';

const { Pool } = pg;

const sslEnabled =
  process.env.DB_SSL === 'true' || process.env.PGSSLMODE === 'require';

const poolConfig = process.env.DATABASE_URL
  ? { connectionString: process.env.DATABASE_URL }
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