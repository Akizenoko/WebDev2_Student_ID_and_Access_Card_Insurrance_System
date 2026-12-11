import express from 'express';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import pool from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';

import { sendOtpEmail } from '../mailer.js';
const router = express.Router();

const otpSecret = () => process.env.JWT_SECRET + '-otp';
const isWmsuStudentEmail = email => /^[^\s@]+@wmsu\.edu\.ph$/.test(email.toLowerCase());

const signToken = (user) =>
    jwt.sign({ id: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: '2h' });

async function getFullUser(userId, db = pool) {
    const { rows } = await db.query(
        'SELECT id, email, role, is_active, must_change_password FROM users WHERE id = $1', [userId]
    );
    const user = rows[0];
    if (!user) return null;

    const table = user.role === 'student' ? 'student_profiles' : 'admin_profiles';
    const p = await db.query(`SELECT * FROM ${table} WHERE user_id = $1`, [user.id]);

    let photoUrl = '/assets/Arle.png';
    if (user.role === 'student' && p.rows[0]) {
        const photoRes = await db.query(`
            SELECT uf.storage_path
            FROM applications a
            JOIN uploaded_files uf ON uf.id = a.photo_file_id
            WHERE a.student_id = $1
            ORDER BY a.submitted_at DESC
            LIMIT 1
        `, [p.rows[0].id]);
        if (photoRes.rows[0]) {
            photoUrl = photoRes.rows[0].storage_path;
        }
    } else if (user.role === 'admin') {
        photoUrl = '/assets/Arle.png';
    }

    const photoRequired = false;

    return {
        id: user.id,
        email: user.email,
        role: user.role,
        isActive: user.is_active,
        profile: p.rows[0] ? { ...p.rows[0], photo_url: photoUrl, photo_required: photoRequired } : null,
        setupRequired: Boolean(user.must_change_password),
    };
}

async function verifyRegistration(id, code, res) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT * FROM pending_registrations WHERE challenge_id = $1 AND expires_at > clock_timestamp() FOR UPDATE', [id]);
    const pending = rows[0];
    if (!pending || pending.attempts >= 5) {
      await client.query('ROLLBACK');
      return pending
        ? res.status(429).json({ message: 'Too many attempts. Please register again.' })
        : res.status(401).json({ message: 'Code expired or already used. Please register again.' });
    }
    if (!isWmsuStudentEmail(pending.email)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ message: 'Use your @wmsu.edu.ph email address for verification' });
    }
    if (!(await bcrypt.compare(code, pending.code_hash))) {
      await client.query('UPDATE pending_registrations SET attempts = attempts + 1 WHERE challenge_id = $1', [id]);
      await client.query('COMMIT');
      return res.status(401).json({ message: 'Incorrect code' });
    }

    const form = pending.registration;
    //roles are hardcoded for the student
    const user = await client.query(
      `INSERT INTO users (email, password_hash, role) VALUES ($1, $2, 'student') RETURNING id, role`,
      [pending.email, pending.password_hash]);
    const userId = user.rows[0].id;
    const cor = await client.query(
      `INSERT INTO uploaded_files (uploaded_by, kind, storage_path, media_type, original_name)
       VALUES ($1, 'cor', $2, $3, 'COR registration document') RETURNING id`,
      [userId, form.cor_image, form.media_type]);
    const profile = await client.query(
      `INSERT INTO student_profiles (user_id, student_number, first_name, middle_name, last_name, program, year_level, college, cor_file_id, guardian_name, guardian_phone, guardian_relationship)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [userId, form.student_number, form.first_name, form.middle_name, form.last_name, form.program,
        form.year_level, form.college, cor.rows[0].id, form.guardian_name, form.guardian_phone, form.guardian_relationship]);
    const profileId = profile.rows[0].id;
    const appRes = await client.query(
      `INSERT INTO applications (application_no, student_id, type, status)
       VALUES ('TEMP', $1, 'New ID', 'submitted') RETURNING id`, [profileId]);
    const applicationNo = `APP-${new Date().getFullYear()}-${String(appRes.rows[0].id).padStart(4, '0')}`;
    await client.query('UPDATE applications SET application_no = $1 WHERE id = $2', [applicationNo, appRes.rows[0].id]);
    await client.query(
      `INSERT INTO status_history (application_id, from_status, to_status, changed_by)
       VALUES ($1, NULL, 'submitted', $2)`, [appRes.rows[0].id, userId]);
    await client.query(
      `INSERT INTO notifications (user_id, application_id, message)
       SELECT id, $1, $2 FROM users WHERE role IN ('admin', 'validator') AND is_active = TRUE`,
      [appRes.rows[0].id, `New student registration ${applicationNo} is waiting for information review.`]);
    await client.query('DELETE FROM pending_registrations WHERE challenge_id = $1', [id]);
    const session = { ...(await getFullUser(userId, client)), token: signToken(user.rows[0]) };
    await client.query('COMMIT');
    return res.json(session);
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {     //this is unique violations if the user exists then it will like basta di pwede ganun logic na yun
      return res.status(409).json({ message: 'Email or student number is already registered' });
    }
    throw err;
  } finally {
    client.release();
  }
}

router.post('/verify-otp', async (req, res) => {
  try {
    const { challenge, code } = req.body;
    if (typeof challenge !== 'string' || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ message: 'Enter the 6-digit code' });
    }
    let payload;
    try { payload = jwt.verify(challenge, otpSecret()); }
    catch { return res.status(401).json({ message: 'Verification expired. Please start again.' }); }
    if (payload.purpose === 'registration') return await verifyRegistration(payload.id, code, res);
    if (payload.purpose !== 'otp') return res.status(401).json({ message: 'Invalid request' });

    const { rows } = await pool.query(
      `SELECT * FROM email_otps
       WHERE user_id = $1 AND used_at IS NULL AND expires_at > NOW()
       ORDER BY id DESC LIMIT 1`, [payload.uid]);
    const otp = rows[0];
    if (!otp) return res.status(401).json({ message: 'Code expired. Please log in again.' });
    if (otp.attempts >= 5) {
      await pool.query('UPDATE email_otps SET used_at = NOW() WHERE id = $1', [otp.id]);
      return res.status(429).json({ message: 'Too many attempts. Please log in again.' });
    }
    if (!(await bcrypt.compare(code, otp.code_hash))) {
      await pool.query('UPDATE email_otps SET attempts = attempts + 1 WHERE id = $1', [otp.id]);
      return res.status(401).json({ message: 'Incorrect code' });
    }
    await pool.query('UPDATE email_otps SET used_at = NOW() WHERE id = $1', [otp.id]);

    const u = await pool.query('SELECT id, role, is_active FROM users WHERE id = $1', [payload.uid]);
    if (!u.rows[0]?.is_active) return res.status(403).json({ message: 'Account is deactivated' });
    res.json({ ...(await getFullUser(u.rows[0].id)), token: signToken(u.rows[0]) });
  } catch (err) { console.error(err); res.status(500).json({ message: 'Server error' }); }
});

router.post('/login', async (req, res) => {
    try {
        const { email, identifier, password } = req.body;
        const loginId = typeof (identifier || email) === 'string' ? (identifier || email).trim() : '';

        if (typeof (identifier || email) !== 'string' || typeof password !== 'string') {
            return res.status(400).json({ message: 'Email or employee number and password must be text' });
        }
        
        if (!loginId || !password) {
            return res.status(400).json({ message: 'Email or employee number and password are required' });
        }

        const { rows } = await pool.query(
            `SELECT u.* FROM users u LEFT JOIN admin_profiles ap ON ap.user_id = u.id
             WHERE LOWER(u.email) = LOWER($1) OR UPPER(ap.employee_no) = UPPER($1)
             ORDER BY CASE WHEN LOWER(u.email) = LOWER($1) THEN 0 ELSE 1 END LIMIT 1`, [loginId]
        );
        const user = rows[0];

        //messages for wrong info typed by user 
        const valid = user && await bcrypt.compare(password, user.password_hash);
        if (!valid) return res.status(401).json({ message: 'Invalid email or password' });
        if (!user.is_active) return res.status(403).json({ message: 'Account is deactivated' });

        await pool.query(`INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details)
          VALUES ($1, 'login', 'user', $1, jsonb_build_object('email', $2::text, 'role', $3::text))`, [user.id, user.email, user.role]);

        // Email OTP is completed when the account is registered. Existing
        // students and staff sign in directly with their registered email and password.
        res.json({ ...(await getFullUser(user.id)), token: signToken(user) });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

router.post('/register', async (req, res) => {
    const { email, password, student_number, first_name, middle_name, last_name, program, year_level, college, guardian_name, guardian_phone, guardian_relationship, cor_image } = req.body;

        const required = [email, password, student_number, first_name, last_name, guardian_name, guardian_phone, guardian_relationship];
    const optional = [middle_name, program, year_level, college];
    if (!required.every(v => typeof v === 'string') ||
        optional.some(v => v != null && typeof v !== 'string')) {
        return res.status(400).json({ message: 'All fields must be text' });
    }
    if (password.length > 72) {
        return res.status(400).json({ message: 'Password is too long (max 72 characters)' });
    }

    if (!email || !password || !student_number || !first_name || !last_name) {
        return res.status(400).json({ message: 'All required fields must be provided' });
    }
    if (password.length < 8) {
        return res.status(400).json({ message: 'Password must be at least 8 characters' });
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!isWmsuStudentEmail(cleanEmail)) {
        return res.status(400).json({ message: 'Use your @wmsu.edu.ph email address for verification' });
    }

    // valid id numbers only ex. 2025-12345
    const cleanStudentNo = String(student_number).trim();
    if (!/^\d{4}-\d{5}$/.test(cleanStudentNo)) {
        return res.status(400).json({ message: 'Student number must look like 2026-12345' });
    }

    const cleanMiddle = String(middle_name ?? '').trim() || null;
if (cleanMiddle && cleanMiddle.length > 100) {
    return res.status(400).json({ message: 'Middle name is too long' });
}
    const cleanCollege = String(college ?? '').trim();
    if (!cleanCollege) return res.status(400).json({ message: 'College is required' });
    const corMatch = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/.exec(typeof cor_image === 'string' ? cor_image : '');
    if (!corMatch) return res.status(400).json({ message: 'A PNG or JPEG image of your current COR is required' });
    const corBytes = Buffer.from(corMatch[2], 'base64');
    if (corBytes.length === 0 || corBytes.length > 2 * 1024 * 1024) return res.status(413).json({ message: 'COR image must be 2 MB or smaller' });

    try {
        const existing = await pool.query(
          `SELECT 1 FROM users WHERE email = $1
           UNION ALL SELECT 1 FROM student_profiles WHERE student_number = $2 LIMIT 1`,
          [cleanEmail, cleanStudentNo]
        );
        if (existing.rowCount) return res.status(409).json({ message: 'Email or student number is already registered' });

        const id = crypto.randomUUID();
        const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
        const registration = {
          student_number: cleanStudentNo, first_name: first_name.trim(), middle_name: cleanMiddle,
          last_name: last_name.trim(), program: program || 'Undecided', year_level: year_level || '1st Year',
          college: cleanCollege, guardian_name: guardian_name.trim(), guardian_phone: guardian_phone.trim(), guardian_relationship: guardian_relationship.trim(), cor_image, media_type: corMatch[1],
        };
        await pool.query('DELETE FROM pending_registrations WHERE expires_at <= NOW()');
        await pool.query(
          `INSERT INTO pending_registrations (challenge_id, email, password_hash, registration, code_hash, expires_at)
           VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL '5 minutes')
           ON CONFLICT (email) DO UPDATE SET challenge_id = EXCLUDED.challenge_id,
             password_hash = EXCLUDED.password_hash, registration = EXCLUDED.registration,
             code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, attempts = 0`,
          [id, cleanEmail, await bcrypt.hash(password, 10), registration, await bcrypt.hash(code, 10)]
        );
        let emailFallback = false;
        try {
          await sendOtpEmail(cleanEmail, code);
        } catch (err) {
          console.error('OTP email delivery failed:', err);
          const allowOtpFallback = process.env.ALLOW_OTP_FALLBACK === 'true';
          if (!allowOtpFallback) {
            await pool.query('DELETE FROM pending_registrations WHERE challenge_id = $1', [id]);
            return res.status(503).json({ message: 'We could not send the verification email. Please try again.' });
          }
          emailFallback = true;
        }
        res.status(202).json({
          otpRequired: true,
          challenge: jwt.sign({ id, purpose: 'registration' }, otpSecret(), { expiresIn: '5m' }),
          email: cleanEmail.replace(/^(.).*(@.*)$/, '$1***$2'),
          ...(emailFallback ? { emailFallback: true, devOtp: code } : {}),
        });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

// Administrators provision validation officers; public registration can only create students.
router.post('/staff/provision', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });
  const { password, employee_no, office } = req.body || {};
  if (![password, employee_no, office].every(v => typeof v === 'string' && v.trim())) return res.status(400).json({ message: 'Employee number, office, and temporary password are required' });
  if (password.length < 8 || password.length > 72) return res.status(400).json({ message: 'Temporary password must be 8–72 characters' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const user = await client.query(`INSERT INTO users (email, password_hash, role, must_change_password) VALUES (NULL, $1, 'validator', TRUE) RETURNING id, role`, [await bcrypt.hash(password, 12)]);
    await client.query('INSERT INTO admin_profiles (user_id, employee_no, office) VALUES ($1, $2, $3)', [user.rows[0].id, employee_no.trim(), office.trim().slice(0, 100)]);
    await client.query(`INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details) VALUES ($1, 'staff_account_created', 'user', $2, $3::jsonb)`, [req.user.id, user.rows[0].id, JSON.stringify({ employee_no: employee_no.trim(), office: office.trim() })]);
    await client.query('COMMIT');
    res.status(201).json({ ...user.rows[0], employee_no: employee_no.trim() });
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') return res.status(409).json({ message: 'Employee number is already in use' });
    console.error(err); res.status(500).json({ message: 'Could not create staff account' });
  } finally { client.release(); }
});

router.post('/staff', requireAuth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });
  return res.status(410).json({ message: 'Use the temporary-password staff provisioning workflow.' });
});

router.post('/logout', requireAuth, (req, res) => {
    // JWT is stateless; the client must discard its token.
    // This endpoint exists so the client can signal session-end
    // (e.g. via navigator.sendBeacon) and for future token-blocklist support.
    res.json({ message: 'Logged out successfully' });
});

router.get('/me', requireAuth, async (req, res) => {
    const user = await getFullUser(req.user.id);
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json(user);
});

router.post('/me/complete-setup', requireAuth, async (req, res) => {
  if (req.user.role !== 'validator' || !req.user.mustChangePassword) return res.status(400).json({ message: 'No staff setup is pending.' });
  const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const confirmation = typeof req.body?.confirm_password === 'string' ? req.body.confirm_password : '';
  if (fullName.length < 2 || fullName.length > 180) return res.status(400).json({ message: 'Enter your full name.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ message: 'Enter a valid active email address.' });
  if (password.length < 8 || password.length > 72 || password !== confirmation) return res.status(400).json({ message: 'Passwords must match and be at least 8 characters.' });
  try {
    const prior = await pool.query('SELECT password_hash FROM users WHERE id=$1 AND must_change_password=TRUE', [req.user.id]);
    if (!prior.rows.length) return res.status(409).json({ message: 'Staff setup has already been completed.' });
    if (await bcrypt.compare(password, prior.rows[0].password_hash)) return res.status(400).json({ message: 'Choose a password different from your temporary password.' });
    const result = await pool.query(`UPDATE users SET email=$1, password_hash=$2, must_change_password=FALSE WHERE id=$3 AND must_change_password=TRUE RETURNING id`, [email, await bcrypt.hash(password, 12), req.user.id]);
    if (!result.rowCount) return res.status(409).json({ message: 'Staff setup has already been completed.' });
    await pool.query('UPDATE admin_profiles SET full_name=$1 WHERE user_id=$2', [fullName, req.user.id]);
    await pool.query(`INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details) VALUES ($1, 'staff_account_setup_completed', 'user', $1, $2::jsonb)`, [req.user.id, JSON.stringify({ email })]);
    const current = await pool.query('SELECT id, role FROM users WHERE id=$1', [req.user.id]);
    res.json({ ...(await getFullUser(req.user.id)), token: signToken(current.rows[0]) });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ message: 'That email address is already in use.' });
    console.error(err); res.status(500).json({ message: 'Could not complete staff setup.' });
  }
});

router.patch('/me/signature', requireAuth, async (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ message: 'Student access required' });
  const fileId = Number(req.body?.file_id);
  if (!Number.isInteger(fileId)) return res.status(400).json({ message: 'Upload your signature image first.' });
  try {
    const file = await pool.query("SELECT id FROM uploaded_files WHERE id = $1 AND uploaded_by = $2 AND kind = 'signature'", [fileId, req.user.id]);
    if (!file.rows.length) return res.status(400).json({ message: 'Invalid signature image.' });
    await pool.query('UPDATE student_profiles SET signature_file_id = $1 WHERE user_id = $2', [fileId, req.user.id]);
    res.json({ signature_file_id: fileId });
  } catch (err) { console.error(err); res.status(500).json({ message: 'Could not save signature image' }); }
});

router.post('/me/cor', requireAuth, async (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ message: 'Student access required.' });
  const fileId = Number(req.body?.file_id);
  if (!Number.isInteger(fileId)) return res.status(400).json({ message: 'Upload your replacement COR first.' });
  try {
    const file = await pool.query("SELECT id FROM uploaded_files WHERE id=$1 AND uploaded_by=$2 AND kind='cor'", [fileId, req.user.id]);
    if (!file.rowCount) return res.status(400).json({ message: 'Invalid COR upload.' });
    const shift = await pool.query(`UPDATE reissuance_requests rr SET shift_cor_file_id=$1, proof_file_id=$1
      FROM applications a JOIN student_profiles sp ON sp.id=a.student_id
      WHERE rr.application_id=a.id AND sp.user_id=$2 AND a.status='needs_correction'
        AND rr.reason ILIKE '%ladderization%' RETURNING sp.id`, [fileId, req.user.id]);
    const result = shift.rowCount ? shift : await pool.query(`UPDATE student_profiles sp SET cor_file_id=$1 WHERE sp.user_id=$2 AND EXISTS (SELECT 1 FROM applications a WHERE a.student_id=sp.id AND a.status='needs_correction' AND a.type='New ID') RETURNING sp.id`, [fileId, req.user.id]);
    if (!result.rowCount) return res.status(409).json({ message: 'A COR correction is not currently requested.' });
    await pool.query(`INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details) VALUES ($1, 'cor_reuploaded', 'student', $2, '{}'::jsonb)`, [req.user.id, result.rows[0].id]);
    res.json({ ok: true });
  } catch (err) { console.error(err); res.status(500).json({ message: 'Could not update COR.' }); }
});

router.patch('/students/:id/signature', requireAuth, async (req, res) => {
  if (!['admin', 'validator'].includes(req.user.role)) return res.status(403).json({ message: 'UPRESS staff access required' });
  const studentId = Number(req.params.id);
  const fileId = Number(req.body?.file_id);
  if (!Number.isInteger(studentId) || !Number.isInteger(fileId)) return res.status(400).json({ message: 'Invalid student or signature image.' });
  try {
    const file = await pool.query("SELECT id FROM uploaded_files WHERE id=$1 AND uploaded_by=$2 AND kind='signature'", [fileId, req.user.id]);
    if (!file.rowCount) return res.status(400).json({ message: 'Save the student signature image first.' });
    const result = await pool.query('UPDATE student_profiles SET signature_file_id=$1 WHERE id=$2 RETURNING id, signature_file_id', [fileId, studentId]);
    if (!result.rowCount) return res.status(404).json({ message: 'Student not found.' });
    await pool.query(`INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details) VALUES ($1, 'student_signature_captured', 'student', $2, '{}'::jsonb)`, [req.user.id, studentId]);
    res.json(result.rows[0]);
  } catch (err) { console.error(err); res.status(500).json({ message: 'Could not save student signature.' }); }
});

router.get('/students/awaiting-photo', requireAuth, async (req, res) => {
  if (!['admin', 'validator'].includes(req.user.role)) return res.status(403).json({ message: 'UPRESS staff access required' });
  try {
    const { rows } = await pool.query(`SELECT sp.id, a.id AS application_id, sp.student_number, sp.first_name, sp.last_name, sp.college, sp.program, sp.year_level, sp.guardian_name, sp.guardian_phone, sp.guardian_relationship, sp.photo_schedule_at, sp.photo_details_confirmed_at, u.email, rr.reason AS reissue_reason, rr.target_program, rr.target_year_level
      FROM student_profiles sp JOIN users u ON u.id = sp.user_id
      JOIN applications a ON a.student_id=sp.id AND a.status='processing' AND a.photo_file_id IS NULL
      LEFT JOIN reissuance_requests rr ON rr.application_id=a.id
      WHERE u.is_active = TRUE AND (
        (a.type='New ID' AND NOT EXISTS (SELECT 1 FROM cards c WHERE c.student_id=sp.id)) OR
        (a.type='Replacement' AND rr.photo_choice='new' AND (rr.reason NOT ILIKE '%lost%' AND rr.reason NOT ILIKE '%stolen%' OR rr.verification_status='verified'))
      )
      ORDER BY a.submitted_at ASC`);
    res.json(rows);
  } catch (err) { console.error(err); res.status(500).json({ message: 'Could not load photo queue' }); }
});

router.patch('/students/:id/photo', requireAuth, async (req, res) => {
  if (!['admin', 'validator'].includes(req.user.role)) return res.status(403).json({ message: 'UPRESS staff access required' });
  const studentId = Number(req.params.id);
  const fileId = Number(req.body?.photo_file_id);
  if (!Number.isInteger(studentId) || !Number.isInteger(fileId)) return res.status(400).json({ message: 'Invalid student or photo' });
  try {
    const photo = await pool.query("SELECT id FROM uploaded_files WHERE id = $1 AND uploaded_by = $2 AND kind = 'id_photo'", [fileId, req.user.id]);
    if (!photo.rows.length) return res.status(400).json({ message: 'Capture an official UPRESS photo first' });
    const { rows } = await pool.query(`UPDATE student_profiles sp SET photo_file_id = $1
      WHERE sp.id = $2 AND sp.photo_file_id IS NULL
        AND sp.photo_details_confirmed_at IS NOT NULL AND sp.photo_schedule_at IS NOT NULL
        AND EXISTS (SELECT 1 FROM applications a LEFT JOIN reissuance_requests rr ON rr.application_id=a.id WHERE a.student_id = sp.id AND a.status = 'processing' AND (a.type = 'New ID' OR (a.type='Replacement' AND rr.photo_choice='new' AND (rr.reason NOT ILIKE '%lost%' AND rr.reason NOT ILIKE '%stolen%' OR rr.verification_status='verified'))))
        AND NOT EXISTS (SELECT 1 FROM cards c WHERE c.student_id = sp.id)
      RETURNING sp.id, sp.photo_file_id`, [fileId, studentId]);
    if (!rows.length) return res.status(409).json({ message: 'Student already has a photo or an ID record' });
    await pool.query(`UPDATE applications SET photo_file_id = $1, updated_at = NOW()
      WHERE student_id = $2 AND type = 'New ID' AND status = 'processing'`, [fileId, studentId]);
    res.json(rows[0]);
  } catch (err) { console.error(err); res.status(500).json({ message: 'Could not save official photo' }); }
});

router.post('/students/:id/capture', requireAuth, async (req, res) => {
  if (!['admin', 'validator'].includes(req.user.role)) return res.status(403).json({ message: 'UPRESS staff access required' });
  const studentId = Number(req.params.id);
  const applicationId = Number(req.body?.application_id);
  const photoId = Number(req.body?.photo_file_id);
  const signatureId = Number(req.body?.signature_file_id);
  if (![studentId, applicationId, photoId, signatureId].every(Number.isInteger)) return res.status(400).json({ message: 'Capture both the photo and signature.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const files = await client.query(`SELECT id, kind FROM uploaded_files WHERE uploaded_by=$1 AND id = ANY($2::int[])`, [req.user.id, [photoId, signatureId]]);
    if (!files.rows.some(file => file.id === photoId && file.kind === 'id_photo') || !files.rows.some(file => file.id === signatureId && file.kind === 'signature')) {
      await client.query('ROLLBACK'); return res.status(400).json({ message: 'Photo and signature must be captured by UPRESS staff.' });
    }
    const target = await client.query(`SELECT a.id, a.type, rr.reason FROM applications a
      LEFT JOIN reissuance_requests rr ON rr.application_id=a.id
      WHERE a.id=$1 AND a.student_id=$2 AND a.status='processing'
        AND (a.type='New ID' OR (a.type='Replacement' AND rr.photo_choice='new' AND (rr.reason NOT ILIKE '%lost%' AND rr.reason NOT ILIKE '%stolen%' OR rr.verification_status='verified')))`, [applicationId, studentId]);
    if (!target.rowCount) { await client.query('ROLLBACK'); return res.status(409).json({ message: 'This student is not waiting for an UPRESS photo capture.' }); }
    const profile = await client.query(`UPDATE student_profiles sp SET photo_file_id=$1, signature_file_id=$2
      WHERE sp.id=$3 AND sp.photo_details_confirmed_at IS NOT NULL AND sp.photo_schedule_at IS NOT NULL
        AND EXISTS (SELECT 1 FROM applications a LEFT JOIN reissuance_requests rr ON rr.application_id=a.id
          WHERE a.id=$4 AND a.student_id=sp.id AND a.status='processing'
            AND (a.type='New ID' OR (a.type='Replacement' AND rr.photo_choice='new' AND (rr.reason NOT ILIKE '%lost%' AND rr.reason NOT ILIKE '%stolen%' OR rr.verification_status='verified'))))
        AND ($5::boolean OR NOT EXISTS (SELECT 1 FROM cards c WHERE c.student_id=sp.id)) RETURNING sp.id`, [photoId, signatureId, studentId, applicationId, target.rows[0].type === 'Replacement']);
    if (!profile.rowCount) { await client.query('ROLLBACK'); return res.status(409).json({ message: 'Student is not scheduled for an UPRESS photo capture.' }); }
    const application = await client.query(`UPDATE applications SET photo_file_id=$1, status='ready', updated_at=NOW() WHERE id=$2 AND student_id=$3 AND status='processing' RETURNING id, application_no`, [photoId, applicationId, studentId]);
    if (!application.rowCount) { await client.query('ROLLBACK'); return res.status(409).json({ message: 'The application is no longer waiting for photo capture.' }); }
    await client.query(`INSERT INTO status_history (application_id, from_status, to_status, changed_by, remarks) VALUES ($1, 'processing', 'ready', $2, 'UPRESS photo and signature captured')`, [application.rows[0].id, req.user.id]);
    await client.query(`INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details) VALUES ($1, 'application_status_changed', 'application', $2, $3::jsonb)`, [req.user.id, application.rows[0].id, JSON.stringify({ from: 'processing', to: 'ready', remarks: 'UPRESS photo and signature captured' })]);
    await client.query(`INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details) VALUES ($1, 'student_photo_signature_captured', 'student', $2, '{}'::jsonb)`, [req.user.id, studentId]);
    await client.query(`INSERT INTO notifications (user_id, application_id, message)
      SELECT sp.user_id, $1, CASE WHEN rr.target_program IS NOT NULL
        THEN 'Your replacement ID showing ' || rr.target_program || ', 3rd Year, is ready. Claim it at UPRESS and surrender your old ACT card.'
        WHEN rr.reason ~* '(lost|stolen|damaged|unreadable|wear|broken)'
        THEN 'Your replacement ID is ready for pickup at UPRESS.'
        ELSE 'Your student ID is ready for pickup at UPRESS.' END
      FROM student_profiles sp LEFT JOIN reissuance_requests rr ON rr.application_id=$1 WHERE sp.id=$2`, [application.rows[0].id, studentId]);
    await client.query('COMMIT'); res.json({ student_id: studentId, photo_file_id: photoId, signature_file_id: signatureId });
  } catch (err) { await client.query('ROLLBACK'); console.error(err); res.status(500).json({ message: 'Could not save photo and signature.' }); }
  finally { client.release(); }
});

router.patch('/students/:id/photo-schedule', requireAuth, async (req, res) => {
  if (!['admin', 'validator'].includes(req.user.role)) return res.status(403).json({ message: 'UPRESS staff access required' });
  const studentId = Number(req.params.id);
  const applicationId = Number(req.body?.application_id);
  const schedule = new Date(req.body?.scheduled_at);
  if (!Number.isInteger(studentId) || !Number.isInteger(applicationId) || Number.isNaN(schedule.getTime()) || schedule <= new Date()) return res.status(400).json({ message: 'Choose a valid future photo appointment.' });
  try {
    const { rows: rulesRows } = await pool.query('SELECT opens_at, closes_at, slot_minutes, max_students_per_slot FROM upress_schedule_rules WHERE id=1');
    const rules = rulesRows[0] || { opens_at: '08:00', closes_at: '17:00', slot_minutes: 15, max_students_per_slot: 10 };
    const openMinute = Number(String(rules.opens_at).slice(0, 2)) * 60 + Number(String(rules.opens_at).slice(3, 5));
    const closeMinute = Number(String(rules.closes_at).slice(0, 2)) * 60 + Number(String(rules.closes_at).slice(3, 5));
    const local = await pool.query(`SELECT EXTRACT(DOW FROM ($1::timestamptz AT TIME ZONE 'Asia/Manila'))::int AS weekday, TO_CHAR($1::timestamptz AT TIME ZONE 'Asia/Manila', 'HH24:MI') AS time, (EXTRACT(HOUR FROM $1::timestamptz AT TIME ZONE 'Asia/Manila') * 60 + EXTRACT(MINUTE FROM $1::timestamptz AT TIME ZONE 'Asia/Manila'))::int AS minute`, [schedule.toISOString()]);
    const localTime = local.rows[0];
    if (localTime.weekday === 0 || localTime.weekday === 6 || localTime.minute < openMinute || (localTime.minute - openMinute) % rules.slot_minutes !== 0 || localTime.minute + rules.slot_minutes > closeMinute) {
      return res.status(400).json({ message: `Choose a weekday appointment during ${String(rules.opens_at).slice(0, 5)}–${String(rules.closes_at).slice(0, 5)} on a ${rules.slot_minutes}-minute slot.` });
    }
    const occupied = await pool.query(`SELECT COUNT(*)::int AS count FROM student_profiles
      WHERE photo_schedule_at IS NOT NULL AND id <> $1
        AND (photo_schedule_at AT TIME ZONE 'Asia/Manila')::date = ($2::timestamptz AT TIME ZONE 'Asia/Manila')::date
        AND FLOOR((EXTRACT(HOUR FROM photo_schedule_at AT TIME ZONE 'Asia/Manila') * 60 + EXTRACT(MINUTE FROM photo_schedule_at AT TIME ZONE 'Asia/Manila') - $5) / $3) = FLOOR(($4::numeric - $5) / $3)`, [studentId, schedule.toISOString(), rules.slot_minutes, localTime.minute, openMinute]);
    if (occupied.rows[0].count >= rules.max_students_per_slot) return res.status(409).json({ message: 'That UPRESS appointment slot is full. Choose another time.' });
    const result = await pool.query(`UPDATE student_profiles sp SET photo_schedule_at = $1, photo_details_confirmed_at = NOW()
      WHERE sp.id = $2 AND EXISTS (SELECT 1 FROM applications a LEFT JOIN reissuance_requests rr ON rr.application_id=a.id
        WHERE a.id=$3 AND a.student_id=sp.id AND a.status='processing'
          AND (a.type='New ID' OR (a.type='Replacement' AND rr.photo_choice='new' AND (rr.reason NOT ILIKE '%lost%' AND rr.reason NOT ILIKE '%stolen%' OR rr.verification_status='verified'))))
      RETURNING sp.id, sp.photo_schedule_at`, [schedule.toISOString(), studentId, applicationId]);
    if (!result.rows.length) return res.status(409).json({ message: 'This application is not awaiting an UPRESS photo appointment.' });
    const request = await pool.query(`SELECT rr.reason FROM applications a LEFT JOIN reissuance_requests rr ON rr.application_id=a.id WHERE a.id=$1`, [applicationId]);
    const notice = /ladderization/i.test(request.rows[0]?.reason || '')
      ? `Your program update was approved. Please proceed to UPRESS for your new photo and signature on ${schedule.toLocaleString('en-PH')}.`
      : `Your details have been confirmed. Please proceed to UPRESS for your ID photo on ${schedule.toLocaleString('en-PH')}.`;
    await pool.query(`INSERT INTO notifications (user_id, application_id, message)
      SELECT user_id, $1, $2 FROM student_profiles WHERE id = $3`, [applicationId, notice, studentId]);
    res.json(result.rows[0]);
  } catch (err) { console.error(err); res.status(500).json({ message: 'Could not assign photo appointment' }); }
});

// GET /api/auth/users (admin only)
router.get('/users', requireAuth, async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ message: 'Admin access required' });
    }
    try {
        const { rows } = await pool.query(`
            SELECT u.id, u.email, u.role, u.is_active, u.created_at,
                   sp.id AS student_profile_id, sp.student_number, sp.first_name, sp.middle_name, sp.last_name, sp.program, sp.year_level,
                   ap.id AS admin_profile_id, ap.employee_no, ap.office, ap.full_name AS staff_full_name
            FROM users u
            LEFT JOIN student_profiles sp ON sp.user_id = u.id
            LEFT JOIN admin_profiles ap   ON ap.user_id = u.id
            ORDER BY u.id ASC
        `);
        res.json(rows.map(r => ({
            id: r.id,
            email: r.email,
            role: r.role,
            isActive: r.is_active,
            createdAt: r.created_at,
            profile: r.role === 'student' ? {
                id: r.student_profile_id,
                student_number: r.student_number,
                first_name: r.first_name,
                middle_name: r.middle_name,
                last_name: r.last_name,
                program: r.program,
                year_level: r.year_level,
            } : {
                id: r.admin_profile_id,
                employee_no: r.employee_no,
                office: r.office,
                full_name: r.staff_full_name,
                photo_url: '/assets/Arle.png',
            }
        })));
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Server error' });
    }
});

router.patch('/users/:id/active', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id === req.user.id) return res.status(400).json({ message: 'Invalid account' });
  const active = req.body.active === true;
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  if (!active && !reason) return res.status(400).json({ message: 'A reason is required to deactivate an account' });
  if (reason.length > 300) return res.status(400).json({ message: 'Reason must be 300 characters or fewer' });
  try {
    const result = await pool.query('UPDATE users SET is_active = $1 WHERE id = $2 RETURNING id, email, role, is_active', [active, id]);
    if (!result.rows.length) return res.status(404).json({ message: 'Account not found' });
    await pool.query('INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details) VALUES ($1, $2, \'user\', $3, $4)', [req.user.id, active ? 'account_activated' : 'account_deactivated', id, JSON.stringify(active ? { targetEmail: result.rows[0].email } : { targetEmail: result.rows[0].email, reason })]);
    res.json(result.rows[0]);
  } catch (err) { console.error(err); res.status(500).json({ message: 'Server error' }); }
});

router.delete('/users/:id', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });
  const targetId = Number(req.params.id);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!Number.isInteger(targetId) || targetId === req.user.id) {
    return res.status(400).json({ message: 'Invalid account' });
  }
  if (!password) return res.status(400).json({ message: 'Enter your admin password to permanently delete this account' });

  const client = await pool.connect();
  try {
    const admin = await client.query('SELECT password_hash FROM users WHERE id = $1 AND role = $2', [req.user.id, 'admin']);
    if (!admin.rows.length || !(await bcrypt.compare(password, admin.rows[0].password_hash))) {
      return res.status(401).json({ message: 'Admin password is incorrect' });
    }

    await client.query('BEGIN');
    const target = await client.query('SELECT id, email, role FROM users WHERE id = $1 FOR UPDATE', [targetId]);
    if (!target.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Account not found' });
    }
    if (target.rows[0].role !== 'student') {
      await client.query('ROLLBACK');
      return res.status(400).json({ message: 'Only student accounts can be permanently deleted here' });
    }

    const profile = await client.query('SELECT id FROM student_profiles WHERE user_id = $1', [targetId]);
    const profileId = profile.rows[0]?.id;
    if (profileId) {
      await client.query(
        `DELETE FROM audit_logs
         WHERE actor_id = $1
            OR (entity_type = 'application' AND entity_id IN (SELECT id FROM applications WHERE student_id = $2))
            OR (entity_type = 'card' AND entity_id IN (SELECT id FROM cards WHERE student_id = $2))
            OR (entity_type = 'user' AND entity_id = $1)`,
        [targetId, profileId]
      );
      await client.query('DELETE FROM reissuance_requests rr USING applications a WHERE rr.application_id = a.id AND a.student_id = $1', [profileId]);
      await client.query('DELETE FROM cards WHERE student_id = $1', [profileId]);
      await client.query('DELETE FROM applications WHERE student_id = $1', [profileId]);
      await client.query('DELETE FROM student_profiles WHERE id = $1', [profileId]);
    }
    await client.query('DELETE FROM uploaded_files WHERE uploaded_by = $1', [targetId]);
    await client.query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details)
       VALUES ($1, 'account_permanently_deleted', 'user', $2, $3::jsonb)`,
      [req.user.id, targetId, JSON.stringify({ accountRole: 'student' })]
    );
    await client.query('DELETE FROM users WHERE id = $1', [targetId]);
    await client.query('COMMIT');
    res.json({ ok: true, message: 'Student account and associated records were permanently deleted' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ message: 'Could not permanently delete the account' });
  } finally {
    client.release();
  }
});

router.post('/forgot-password', async (req, res) => {
  try {
    const raw = req.body?.identifier ?? req.body?.email;
    const loginId = typeof raw === 'string' ? raw.trim() : '';
    if (!loginId) {
      return res.status(400).json({ message: 'Enter your registered email or employee number' });
    }

    const { rows } = await pool.query(
      `SELECT u.id, u.email, u.role, u.is_active
       FROM users u LEFT JOIN admin_profiles ap ON ap.user_id = u.id
       WHERE LOWER(u.email) = LOWER($1) OR UPPER(ap.employee_no) = UPPER($1)
       ORDER BY CASE WHEN LOWER(u.email) = LOWER($1) THEN 0 ELSE 1 END LIMIT 1`,
      [loginId]
    );
    const user = rows[0];
    if (!user) {
      return res.status(404).json({ message: 'No registered account matched that email or employee number' });
    }
    if (!user.is_active) {
      return res.status(403).json({ message: 'Account is deactivated. Contact the administrator.' });
    }
    if (!user.email) {
      return res.status(400).json({ message: 'This staff account has no email set yet. Sign in with your temporary password or contact the administrator.' });
    }

    const recent = await pool.query(
      `SELECT 1 FROM email_otps
       WHERE user_id = $1 AND used_at IS NULL AND created_at > NOW() - INTERVAL '30 seconds'
       LIMIT 1`,
      [user.id]
    );
    if (recent.rowCount) {
      return res.status(429).json({ message: 'Please wait 30 seconds before requesting another verification code.' });
    }

    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    await pool.query('UPDATE email_otps SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [user.id]);
    const inserted = await pool.query(
      `INSERT INTO email_otps (user_id, code_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '5 minutes') RETURNING id`,
      [user.id, await bcrypt.hash(code, 10)]
    );

    let emailFallback = false;
    try {
      await sendOtpEmail(user.email, code);
    } catch (err) {
      console.error('Password reset OTP email delivery failed:', err);
      const allowOtpFallback = process.env.ALLOW_OTP_FALLBACK === 'true'
        || (process.env.DEMO_OTP_FALLBACK === 'true' && process.env.NODE_ENV?.toLowerCase() !== 'production');
      if (!allowOtpFallback) {
        await pool.query('DELETE FROM email_otps WHERE id = $1', [inserted.rows[0].id]);
        return res.status(503).json({ message: 'We could not send the verification email. Please try again.' });
      }
      emailFallback = true;
    }

    res.status(202).json({
      challenge: jwt.sign({ uid: user.id, purpose: 'password_reset' }, otpSecret(), { expiresIn: '5m' }),
      email: user.email.replace(/^(.).*(@.*)$/, '$1***$2'),
      ...(emailFallback ? { emailFallback: true, devOtp: code } : {}),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

router.post('/reset-password', async (req, res) => {
  const { challenge, code, password, confirm_password } = req.body || {};
  if (typeof challenge !== 'string' || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
    return res.status(400).json({ message: 'Enter the 6-digit verification code' });
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 72) {
    return res.status(400).json({ message: 'New password must be 8–72 characters' });
  }
  if (password !== confirm_password) {
    return res.status(400).json({ message: 'Passwords do not match' });
  }

  let payload;
  try {
    payload = jwt.verify(challenge, otpSecret());
  } catch {
    return res.status(401).json({ message: 'Reset session expired. Please request a new code.' });
  }
  if (payload.purpose !== 'password_reset' || !Number.isInteger(payload.uid)) {
    return res.status(401).json({ message: 'Invalid reset request' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const otpRes = await client.query(
      `SELECT * FROM email_otps
       WHERE user_id = $1 AND used_at IS NULL AND expires_at > NOW()
       ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [payload.uid]
    );
    const otp = otpRes.rows[0];
    if (!otp) {
      await client.query('ROLLBACK');
      return res.status(401).json({ message: 'Code expired or already used. Please request a new code.' });
    }
    if (otp.attempts >= 5) {
      await client.query('UPDATE email_otps SET used_at = NOW() WHERE id = $1', [otp.id]);
      await client.query('COMMIT');
      return res.status(429).json({ message: 'Too many attempts. Please request a new code.' });
    }
    if (!(await bcrypt.compare(code, otp.code_hash))) {
      await client.query('UPDATE email_otps SET attempts = attempts + 1 WHERE id = $1', [otp.id]);
      await client.query('COMMIT');
      return res.status(401).json({ message: 'Incorrect verification code' });
    }

    const userRes = await client.query(
      'SELECT id, email, role, is_active FROM users WHERE id = $1 FOR UPDATE',
      [payload.uid]
    );
    const user = userRes.rows[0];
    if (!user || !user.is_active) {
      await client.query('ROLLBACK');
      return res.status(403).json({ message: 'Account is deactivated' });
    }

    await client.query('UPDATE email_otps SET used_at = NOW() WHERE id = $1', [otp.id]);
    const nextHash = await bcrypt.hash(password, 10);
    await client.query(
      `UPDATE users
       SET password_hash = $1,
           must_change_password = CASE WHEN email IS NOT NULL THEN FALSE ELSE must_change_password END
       WHERE id = $2`,
      [nextHash, user.id]
    );
    await client.query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details)
       VALUES ($1, 'password_reset', 'user', $1, $2::jsonb)`,
      [user.id, JSON.stringify({ role: user.role })]
    );
    await client.query('COMMIT');
    res.json({ ok: true, message: 'Password updated. Sign in with your new password.' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  } finally {
    client.release();
  }
});

router.get('/audit-logs', requireAuth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });
  try {
    const { rows } = await pool.query(`SELECT l.id, l.action, l.entity_type, l.entity_id, l.details, l.created_at, u.email AS actor_email, u.role AS actor_role
      FROM audit_logs l LEFT JOIN users u ON u.id = l.actor_id ORDER BY l.created_at DESC LIMIT 500`);
    res.json(rows);
  } catch (err) { console.error(err); res.status(500).json({ message: 'Server error' }); }
});

export default router;
