import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { readFile } from 'fs/promises';
import authRoutes from './routes/auth.js';
import applicationRoutes from './routes/applications.js';
import reissuanceRoutes from './routes/reissuance.js';
import cardsRoutes from './routes/cards.js';
import filesRoutes from './routes/files.js';
import reportsRoutes from './routes/reports.js';
import notificationRoutes from './routes/notifications.js';
import facilityRoutes from './routes/facilities.js';
import accessRoutes from './routes/access.js';
import revalidationRoutes from './routes/revalidation.js';
import scheduleRoutes from './routes/schedule.js';
import { ensureAccessSchema } from './db/accessSchema.js';
import 'dotenv/config';
import { requireAuth } from './middleware/auth.js';
import pool from './db/pool.js';
import { seedDatabase } from './db/seed.js';
import { getMailerConfig, verifyMailer } from './mailer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distPath = path.resolve(__dirname, '../dist');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

app.use('/api/reports', requireAuth, reportsRoutes);
app.use('/api/notifications', requireAuth, notificationRoutes);
app.use('/api/auth', authRoutes);                       //login/register
app.use('/api/applications', requireAuth, applicationRoutes);
app.use('/api/reissuance', requireAuth, reissuanceRoutes);
app.use('/api/cards', requireAuth, cardsRoutes);
app.use('/api/files', requireAuth, filesRoutes);
app.use('/api/facilities', requireAuth, facilityRoutes);
app.use('/api/access', requireAuth, accessRoutes);
app.use('/api/revalidation', requireAuth, revalidationRoutes);
app.use('/api/schedule', requireAuth, scheduleRoutes);

app.get('/api/health', async (req, res) => {
  const { configured: mailerConfigured, mode: mailerMode } = getMailerConfig();
  try {
    await pool.query('SELECT 1');
    res.json({
      status: 'ok',
      db: 'connected',
      mailerConfigured,
      mailerMode,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Health check DB error:', err.message);
    res.status(500).json({
      status: 'error',
      db: 'disconnected',
      mailerConfigured,
      mailerMode,
      timestamp: new Date().toISOString(),
    });
  }
});

app.use(express.static(distPath));

app.get('/{*splat}', (req, res, next) => {
  if (req.path.startsWith('/api')) {
    return next();
  }
  res.sendFile(path.join(distPath, 'index.html'));
});



async function start() {
  const schemaPath = path.resolve(__dirname, '../database/schema.sql');
  const schemaSql = await readFile(schemaPath, 'utf8');
  await pool.query(schemaSql);
  if (process.env.AUTO_SEED !== 'false') {
    await seedDatabase(pool);
  }

  await pool.query(`CREATE TABLE IF NOT EXISTS pending_registrations (
  challenge_id UUID PRIMARY KEY,
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  registration JSONB NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL
)`);
  await ensureAccessSchema(pool);
  await pool.query('ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS photo_file_id INT REFERENCES uploaded_files(id)');
  await pool.query('ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS guardian_name VARCHAR(150)');
  await pool.query('ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS guardian_phone VARCHAR(40)');
  await pool.query('ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS signature_file_id INT REFERENCES uploaded_files(id)');
  await pool.query('ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS photo_schedule_at TIMESTAMPTZ');
  await pool.query('ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS photo_details_confirmed_at TIMESTAMPTZ');
  // Keep existing local databases compatible with the current reissuance flow.
  await pool.query(
    'ALTER TABLE reissuance_requests ADD COLUMN IF NOT EXISTS proof_file_id INT REFERENCES uploaded_files(id)'
  );
  await pool.query(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id BIGSERIAL PRIMARY KEY,
      actor_id INT REFERENCES users(id) ON DELETE SET NULL,
      action VARCHAR(80) NOT NULL,
      entity_type VARCHAR(40),
      entity_id INT,
      details JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC)');
  await pool.query("ALTER TABLE cards ADD COLUMN IF NOT EXISTS access_status VARCHAR(15) NOT NULL DEFAULT 'inactive' CHECK (access_status IN ('inactive', 'requested', 'active', 'suspended'))");
  await pool.query('ALTER TABLE cards ADD COLUMN IF NOT EXISTS access_activated_at TIMESTAMPTZ');
  await pool.query('ALTER TABLE cards ADD COLUMN IF NOT EXISTS validated_semester VARCHAR(30)');
  await pool.query('ALTER TABLE cards ADD COLUMN IF NOT EXISTS validated_at TIMESTAMPTZ');
  await pool.query('ALTER TABLE reissuance_requests ADD COLUMN IF NOT EXISTS original_card_number VARCHAR(40)');
  await pool.query(`
    UPDATE reissuance_requests rr SET original_card_number = c.card_number
    FROM cards c WHERE rr.original_card_id = c.id AND rr.original_card_number IS NULL
  `);
  await pool.query('ALTER TABLE reissuance_requests ALTER COLUMN original_card_id DROP NOT NULL');
  await pool.query('ALTER TABLE reissuance_requests DROP CONSTRAINT IF EXISTS reissuance_requests_original_card_id_fkey');
  await pool.query(`
    ALTER TABLE reissuance_requests ADD CONSTRAINT reissuance_requests_original_card_id_fkey
    FOREIGN KEY (original_card_id) REFERENCES cards(id) ON DELETE SET NULL
  `);
  await pool.query(`
    UPDATE cards
    SET valid_until = (COALESCE(validated_at::date, issue_date) + INTERVAL '5 months')::date
    WHERE valid_until > (COALESCE(validated_at::date, issue_date) + INTERVAL '5 months')::date
  `);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
    void verifyMailer();
  });
}

start().catch(error => {
  console.error('Server startup failed:', error);
  process.exit(1);
});
