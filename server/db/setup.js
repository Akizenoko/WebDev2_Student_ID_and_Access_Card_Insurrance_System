import { readFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import pool from './pool.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function setup() {
  try {
    const schemaPath = path.resolve(__dirname, '../../database/schema.sql');
    const schemaSql = await readFile(schemaPath, 'utf8');
    await pool.query(schemaSql);
    console.log('Database schema setup complete.');
  } catch (error) {
    console.error('Database setup failed:', error);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

setup();
