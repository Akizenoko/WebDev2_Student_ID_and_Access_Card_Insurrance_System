import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import nodemailer from 'nodemailer';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import pool from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';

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
  let mailShouldFail = false;
  t.mock.method(nodemailer, 'createTransport', () => ({
    sendMail: async mail => {
      if (mailShouldFail) throw new Error('SMTP connection timeout');
      code = mail.text.match(/\b\d{6}\b/)[0];
    },
  }));
  process.env.JWT_SECRET = 'registration-integration-test';
  const app = express();
  app.use(express.json(), (await import('../routes/auth.js')).default);
  app.use('/applications', requireAuth, (await import('../routes/applications.js')).default);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const post = (path, body) => fetch('http://127.0.0.1:' + server.address().port + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const form = {
    email: 'otp@wmsu.edu.ph', password: 'TestPass123', student_number: '2026-01234',
    first_name: 'Test', last_name: 'Student', college: 'Engineering',
    cor_image: 'data:image/png;base64,Y29y',
  };
  async function checkRecords(expected) {
    for (const table of ['users', 'student_profiles', 'uploaded_files']) {
      const where = table === 'users' ? " WHERE role = 'student'" : '';
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM ' + table + where)).rows[0].n, expected, table);
    }
  }
  const start = async () => {
    const response = await post('/register', form);
    assert.ok(response.ok);
    return (await response.json()).challenge;
  };
  const verify = (challenge, input) => post('/verify-otp', { challenge, code: input });
  mailShouldFail = true;
  const deliveryFailure = await post('/register', form);
  assert.equal(deliveryFailure.status, 503);
  assert.match((await deliveryFailure.json()).message, /could not send/i);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM pending_registrations')).rows[0].n, 0);
  mailShouldFail = false;
  for (const email of ['otp@gmail.com', 'otp@ewmsu.edu.ph', 'otp@sub.wmsu.edu.ph', 'otp@wmsu.edu.ph.evil.test']) {
    const response = await post('/register', { ...form, email });
    assert.equal(response.status, 400, email);
    assert.match((await response.json()).message, /@wmsu\.edu\.ph/);
  }
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM pending_registrations')).rows[0].n, 0);
  const staleChallenge = await start();
  await pool.query("UPDATE pending_registrations SET email = 'otp@gmail.com'");
  const staleResponse = await verify(staleChallenge, code);
  assert.equal(staleResponse.status, 400);
  assert.match((await staleResponse.json()).message, /@wmsu\.edu\.ph/);
  await checkRecords(0);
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
  const staffUser = await pool.query("INSERT INTO users (email, password_hash, role) VALUES ('upress@wmsu.edu.ph', $1, 'validator') RETURNING id", [await bcrypt.hash('TestPass123456', 10)]);
  const staffId = staffUser.rows[0].id;
  await pool.query("INSERT INTO admin_profiles (user_id, employee_no, office) VALUES ($1, 'UP-001', 'UPRESS')", [staffId]);
  const challenge = await start();
  const results = await Promise.all([verify(challenge, code), verify(challenge, code)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 401]);
  const studentSession = await results.find(r => r.ok).json();
  assert.ok(studentSession.token);
  assert.equal(studentSession.profile.photo_required, true);
  await checkRecords(1);
  const photoNotices = await pool.query("SELECT message FROM notifications WHERE user_id = $1 AND message LIKE 'UPRESS photo request:%'", [staffId]);
  assert.equal(photoNotices.rows.length, 1);
  assert.match(photoNotices.rows[0].message, /2026-01234/);
  const authenticatedPost = (path, body, token) => fetch('http://127.0.0.1:' + server.address().port + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
  });
  const authenticatedPatch = (path, body, token) => fetch('http://127.0.0.1:' + server.address().port + path, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
  });
  assert.equal((await authenticatedPost('/applications', { type: 'New ID' }, studentSession.token)).status, 409);
  const staffToken = jwt.sign({ id: staffId, role: 'validator' }, process.env.JWT_SECRET, { expiresIn: '2h' });
  const photoQueue = await fetch('http://127.0.0.1:' + server.address().port + '/students/awaiting-photo', { headers: { Authorization: `Bearer ${staffToken}` } });
  assert.equal(photoQueue.status, 200);
  assert.equal((await photoQueue.json())[0].id, studentSession.profile.id);
  assert.equal((await fetch('http://127.0.0.1:' + server.address().port + '/students/awaiting-photo', { headers: { Authorization: `Bearer ${studentSession.token}` } })).status, 403);
  const file = await pool.query("INSERT INTO uploaded_files (uploaded_by, kind, storage_path) VALUES ($1, 'id_photo', 'data:image/jpeg;base64,/9j/') RETURNING id", [staffId]);
  assert.equal((await authenticatedPatch(`/students/${studentSession.profile.id}/photo`, { photo_file_id: file.rows[0].id }, studentSession.token)).status, 403);
  const photoResponse = await authenticatedPatch(`/students/${studentSession.profile.id}/photo`, { photo_file_id: file.rows[0].id }, staffToken);
  assert.equal(photoResponse.status, 200);
  const emptyQueue = await fetch('http://127.0.0.1:' + server.address().port + '/students/awaiting-photo', { headers: { Authorization: `Bearer ${staffToken}` } });
  assert.deepEqual(await emptyQueue.json(), []);
  const refreshedProfile = await fetch('http://127.0.0.1:' + server.address().port + '/me', { headers: { Authorization: `Bearer ${studentSession.token}` } });
  assert.equal((await refreshedProfile.json()).profile.photo_required, false);
  const applicationResponse = await authenticatedPost('/applications', { type: 'New ID' }, studentSession.token);
  assert.equal(applicationResponse.status, 201);
  assert.equal((await applicationResponse.json()).photo_file_id, file.rows[0].id);
  assert.equal((await post('/login', form)).status, 200);
  assert.equal((await post('/register', form)).status, 409);
});
