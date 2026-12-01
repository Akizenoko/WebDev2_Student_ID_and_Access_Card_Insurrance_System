import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import nodemailer from 'nodemailer';
import pool from '../db/pool.js';

test('student records exist only after one successful OTP verification', async t => {
  const schema = 'registration_test_' + randomUUID().replaceAll('-', '');
  pool.options.options = '-c search_path=' + schema;
  await pool.query('CREATE SCHEMA ' + schema);
  t.after(async () => {
    try { await pool.query('DROP SCHEMA ' + schema + ' CASCADE'); }
    finally { await pool.end(); }
  });
  await pool.query(await readFile(new URL('../../database/schema.sql', import.meta.url), 'utf8'));

  let code;
  t.mock.method(nodemailer, 'createTransport', () => ({
    sendMail: async mail => { code = mail.text.match(/\b\d{6}\b/)[0]; },
  }));
  process.env.JWT_SECRET = 'registration-integration-test';
  const app = express();
  app.use(express.json(), (await import('../routes/auth.js')).default);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const post = (path, body) => fetch('http://127.0.0.1:' + server.address().port + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const form = {
    email: 'otp@example.test', password: 'TestPass123', student_number: '2026-01234',
    first_name: 'Test', last_name: 'Student', college: 'Engineering',
    cor_image: 'data:image/png;base64,Y29y',
  };
  async function checkRecords(expected) {
    for (const table of ['users', 'student_profiles', 'uploaded_files']) {
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM ' + table)).rows[0].n, expected, table);
    }
  }
  const start = async () => {
    const response = await post('/register', form);
    assert.ok(response.ok);
    return (await response.json()).challenge;
  };
  const verify = (challenge, input) => post('/verify-otp', { challenge, code: input });
  const first = await start();
  await checkRecords(0);
  assert.equal((await post('/login', form)).status, 401);
  const wrong = code === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i++) assert.equal((await verify(first, wrong)).status, 401);
  assert.equal((await verify(first, code)).status, 429);
  await checkRecords(0);
  const expired = await start();
  await pool.query("UPDATE pending_registrations SET expires_at = NOW() - INTERVAL '1 second'");
  assert.equal((await verify(expired, code)).status, 401);
  await checkRecords(0);
  const challenge = await start();
  const results = await Promise.all([verify(challenge, code), verify(challenge, code)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 401]);
  assert.ok((await results.find(r => r.ok).json()).token);
  await checkRecords(1);
  assert.equal((await post('/login', form)).status, 200);
  assert.equal((await post('/register', form)).status, 409);
});
