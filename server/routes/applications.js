import crypto from 'crypto';
import express from 'express';
import pool from '../db/pool.js';
import { requireRole } from '../middleware/auth.js';
import { facilityCodesForStudent } from '../services/facilityAccess.js';
import { retireCardCredential } from '../services/cardRetirement.js';

const router = express.Router();

// Reusable query that joins all related tables for a full application object
const FULL_APPLICATION_QUERY = `
  SELECT
    a.*,
    sp.id          AS student_prof_id,
    sp.student_number,
    sp.first_name,
    sp.last_name,
    sp.middle_name,
    sp.program,
    sp.college,
    sp.cor_file_id,
    sp.year_level,
    sp.guardian_name,
    sp.guardian_relationship,
    sp.guardian_phone,
    sp.signature_file_id,
    sp.photo_schedule_at,
    su.email       AS student_email,
    ap.id          AS admin_prof_id,
    ap.employee_no,
    ap.office,
    au.email       AS admin_email,
    uf.id          AS photo_id,
    uf.storage_path,
    uf.media_type,
    cor.storage_path AS cor_storage_path,
    cor.media_type AS cor_media_type,
    c.id           AS card_id,
    c.card_number,
    c.status       AS card_status,
    c.issue_date,
    c.valid_until,
    rr.id          AS reissuance_id,
    rr.reason,
    rr.target_program,
    rr.target_year_level,
    rr.photo_choice,
    rr.fee_amount,
    rr.payment_reference AS reissue_payment_reference,
    rr.verification_status AS reissue_verification_status,
    rr.verified_at AS reissue_verified_at,
    rr.original_card_id,
    rr.original_card_number,
    rr_proof.id AS reissuance_proof_id,
    rr_proof.storage_path AS reissuance_proof_storage_path,
    rr_proof.media_type AS reissuance_proof_media_type,
    rr_proof.original_name AS reissuance_proof_original_name,
    orig_a.type    AS original_card_type,
    sh_hist.history_logs
  FROM applications a
  LEFT JOIN student_profiles sp ON sp.id = a.student_id
  LEFT JOIN users su             ON su.id = sp.user_id
  LEFT JOIN admin_profiles ap    ON ap.id = a.assigned_to
  LEFT JOIN users au             ON au.id = ap.user_id
  LEFT JOIN uploaded_files uf    ON uf.id = a.photo_file_id
  LEFT JOIN uploaded_files cor   ON cor.id = sp.cor_file_id
  LEFT JOIN cards c              ON c.application_id = a.id
  LEFT JOIN reissuance_requests rr ON rr.application_id = a.id
  LEFT JOIN uploaded_files rr_proof ON rr_proof.id = rr.proof_file_id
  LEFT JOIN cards orig_c        ON orig_c.id = rr.original_card_id
  LEFT JOIN applications orig_a ON orig_a.id = orig_c.application_id
  LEFT JOIN LATERAL (
    SELECT COALESCE(json_agg(json_build_object(
      'id', sh.id,
      'application_id', sh.application_id,
      'from_status', sh.from_status,
      'to_status', sh.to_status,
      'remarks', sh.remarks,
      'changed_at', sh.changed_at,
      'changer_role', u.role,
      'changer_email', u.email
    ) ORDER BY sh.changed_at ASC), '[]'::json) AS history_logs
    FROM status_history sh
    LEFT JOIN users u ON u.id = sh.changed_by
    WHERE sh.application_id = a.id
  ) sh_hist ON true
`;

function shapeApplication(row) {
  return {
    id:             row.id,
    application_no: row.application_no,
    student_id:     row.student_id,
    assigned_to:    row.assigned_to,
    photo_file_id:  row.photo_file_id,
    type:           row.type,
    status:         row.status,
    remarks:        row.remarks,
    submitted_at:   row.submitted_at,
    updated_at:     row.updated_at,
    history:        row.history_logs || [],
    student: row.student_prof_id ? {
      id:             row.student_prof_id,
      student_number: row.student_number,
      first_name:     row.first_name,
      middle_name:    row.middle_name,
      last_name:      row.last_name,
      program:        row.program,
      college:        row.college,
      cor_file_id:    row.cor_file_id,
      cor: row.cor_file_id ? {
        storage_path: row.cor_storage_path,
        media_type: row.cor_media_type,
      } : null,
      year_level:     row.year_level,
      guardian_name:  row.guardian_name,
      guardian_relationship: row.guardian_relationship,
      guardian_phone: row.guardian_phone,
      signature_file_id: row.signature_file_id,
      photo_schedule_at: row.photo_schedule_at,
      email:          row.student_email,
    } : null,
    assignedAdmin: row.admin_prof_id ? {
      id:          row.admin_prof_id,
      employee_no: row.employee_no,
      office:      row.office,
      email:       row.admin_email,
    } : null,
    photo: row.photo_id ? {
      id:           row.photo_id,
      storage_path: row.storage_path,
      media_type:   row.media_type,
    } : null,
    card: row.card_id ? {
      id:           row.card_id,
      card_number:  row.card_number,
      status:       row.card_status,
      issue_date:   row.issue_date,
      valid_until:  row.valid_until,
    } : null,
    reissuance: row.reissuance_id ? {
      id:         row.reissuance_id,
      reason:     row.reason,
      target_program: row.target_program,
      target_year_level: row.target_year_level,
      photo_choice: row.photo_choice,
      fee_amount: row.fee_amount,
      payment_reference: row.reissue_payment_reference,
      verification_status: row.reissue_verification_status,
      verified_at: row.reissue_verified_at,
      original_card_id: row.original_card_id,
      original_card_number: row.original_card_number,
      original_card_type: row.original_card_type === 'Access Card' ? 'Access Card' : 'Student ID',
      proof: row.reissuance_proof_id ? {
        id: row.reissuance_proof_id,
        storage_path: row.reissuance_proof_storage_path,
        media_type: row.reissuance_proof_media_type,
        original_name: row.reissuance_proof_original_name,
      } : null,
    } : null,
  };
}

// GET /api/applications
router.get('/', async (req, res) => {
  try {
    const { student_id, status, type, search, college, date_from, date_to } = req.query;
    const conditions = [];
    const values = [];

        if (req.user.role === 'student') {
      // students ALWAYS see only their own, no matter what they send
      values.push(req.user.profileId);
      conditions.push(`a.student_id = $${values.length}`);
      // Never return soft-deleted applications in student tracking
      conditions.push('a.deleted_at IS NULL');
    } else {
      if (student_id) {
        values.push(Number(student_id));
        conditions.push(`a.student_id = $${values.length}`);
      }
      if (req.query.archived === 'true') {
        conditions.push('a.deleted_at IS NOT NULL');
      } else if (req.query.archived === 'false') {
        conditions.push('a.deleted_at IS NULL');
      }
    }

    if (status && status !== 'all') {
      values.push(status.toLowerCase());
      conditions.push(`LOWER(a.status) = $${values.length}`);
    }
    if (type && type !== 'all') {
      values.push(type.toLowerCase());
      conditions.push(`LOWER(a.type) = $${values.length}`);
    }
    if (search) {
      values.push(`%${search.toLowerCase()}%`);
      const i = values.length;
      conditions.push(`(
        LOWER(a.application_no) LIKE $${i} OR
        LOWER(sp.first_name)    LIKE $${i} OR
        LOWER(sp.middle_name)    LIKE $${i} OR
        LOWER(sp.last_name)     LIKE $${i} OR
        LOWER(sp.student_number) LIKE $${i} OR
        LOWER(sp.program)       LIKE $${i}
      )`);
    }
    if (college && college !== 'all') {
      values.push(college);
      conditions.push(`sp.college = $${values.length}`);
    }
    if (date_from) {
      values.push(date_from);
      conditions.push(`a.submitted_at >= $${values.length}::date`);
    }
    if (date_to) {
      values.push(date_to);
      conditions.push(`a.submitted_at < ($${values.length}::date + INTERVAL '1 day')`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows } = await pool.query(
      `${FULL_APPLICATION_QUERY} ${where} ORDER BY a.submitted_at DESC`,
      values
    );

    res.json(rows.map(shapeApplication));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// GET /api/applications/:id
router.get('/:id', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `${FULL_APPLICATION_QUERY} WHERE a.id = $1`,
      [Number(req.params.id)]
    );
   const row = rows[0];

    // 404 for both "doesn't exist" and "not yours"
    if (!row || (req.user.role === 'student' && row.student_id !== req.user.profileId)) {
      return res.status(404).json({ message: 'Application not found' });
    }
    res.json(shapeApplication(row));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// POST /api/applications
router.post('/', async (req, res) => {
  const { photo_file_id } = req.body;
  const isStudent = req.user.role === 'student';
  const student_id = isStudent ? req.user.profileId : req.body.student_id;
  const requestedType = req.body.type;
  // The university ID is the single physical credential and doubles as the
  // access card. A student can request only an initial ID, renewal, or
  // documented replacement.
  const allowedTypes = ['New ID', 'Replacement', 'Renewal'];
  const type = allowedTypes.includes(requestedType) ? requestedType : 'New ID';
  if (!student_id) return res.status(400).json({ message: 'student_id is required' });

  // Official ID photos are captured by authorised staff at UPRESS, never supplied by students.
  if (isStudent && photo_file_id) return res.status(400).json({ message: 'ID photos are captured by UPRESS staff after verification' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // verify student exists; FOR UPDATE locks the row so two simultaneous
    // requests from the same student can't both pass the duplicate check
    const sp = await client.query(
      'SELECT id, photo_file_id FROM student_profiles WHERE id = $1 FOR UPDATE',
      [Number(student_id)]
    );
    if (!sp.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Student profile not found' });
    }
    if (type === 'New ID' && isStudent && !sp.rows[0].photo_file_id) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'Visit UPRESS for your official ID photo before applying' });
    }

    if (type === 'New ID') {
      const { rows } = await client.query(
        `SELECT
           EXISTS (SELECT 1 FROM applications WHERE student_id = $1 AND type = 'New ID' AND status != 'rejected') AS has_app,
           EXISTS (SELECT 1 FROM cards        WHERE student_id = $1) AS has_card`,
        [Number(student_id)]
      );
      if (rows[0].has_app || rows[0].has_card) {
        await client.query('ROLLBACK');
        return res.status(409).json({ message: 'You already have a university ID record. Use reissuance for a lost or damaged ID, or renew once it expires.' });
      }
    }

    if (type === 'Renewal') {
      const { rows } = await client.query(
        `SELECT EXISTS (SELECT 1 FROM applications WHERE student_id = $1 AND type = 'Renewal' AND status IN ('submitted', 'processing', 'ready')) AS in_progress`,
        [Number(student_id)]
      );
      if (rows[0].in_progress) {
        await client.query('ROLLBACK');
        return res.status(409).json({ message: 'You already have a Card Renewal application in progress.' });
      }

      // Card validation check: student can only renew once the valid until is over
      const cardRes = await client.query(
        `SELECT * FROM cards WHERE student_id = $1`,
        [Number(student_id)]
      );
      const hasExpiredCard = cardRes.rows.some(c => {
        if (c.status === 'expired') return true;
        if (!c.valid_until) return false;
        const validDate = new Date(c.valid_until);
        return !isNaN(validDate.getTime()) && validDate.getTime() < Date.now();
      });

      if (!hasExpiredCard) {
        await client.query('ROLLBACK');
        return res.status(400).json({ message: 'You can only renew your card once the valid until date is over.' });
      }
    }

    if (type === 'Replacement') {
      const { rows } = await client.query(
        `SELECT EXISTS (
           SELECT 1 FROM applications 
           WHERE student_id = $1 AND type IN ('Replacement', 'Renewal') AND status IN ('submitted', 'processing', 'ready')
         ) AS in_progress`,
        [Number(student_id)]
      );
      if (rows[0].in_progress) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          message: 'You already have an active reissue request in progress. You can only submit one reissue request at a time across both access and ID cards.'
        });
      }
    }

    // photo must exist and (for students) belong to the caller if photo_file_id is provided
    if (photo_file_id) {
      const f = await client.query('SELECT uploaded_by FROM uploaded_files WHERE id = $1', [Number(photo_file_id)]);
      if (!f.rows.length || (isStudent && f.rows[0].uploaded_by !== req.user.id)) {
        await client.query('ROLLBACK');
        return res.status(400).json({ message: 'Invalid photo' });
      }
    }

    // get default admin to assign to
    const adminRes = await client.query('SELECT id FROM admin_profiles LIMIT 1');
    const assignedTo = adminRes.rows[0]?.id || null;

    const year = new Date().getFullYear();

    const appRes = await client.query(
      `INSERT INTO applications (application_no, student_id, assigned_to, photo_file_id, type, status)
       VALUES ('TEMP', $1, $2, $3, $4, 'submitted') RETURNING id`,
      [Number(student_id), assignedTo, type === 'New ID' && isStudent ? sp.rows[0].photo_file_id : (photo_file_id ? Number(photo_file_id) : null), type]
    );
    const appId = appRes.rows[0].id;
    const appNo = `APP-${year}-${String(appId).padStart(4, '0')}`;
    await client.query('UPDATE applications SET application_no = $1 WHERE id = $2', [appNo, appId]);

    await client.query(
      `INSERT INTO status_history (application_id, from_status, to_status, changed_by)
       VALUES ($1, NULL, 'submitted', $2)`,
      [appId, req.user.id]
    );

    await client.query(
      `INSERT INTO notifications (user_id, application_id, message)
       SELECT id, $1, $2
       FROM users
       WHERE role IN ('admin', 'validator') AND is_active = TRUE`,
      [appId, `New ${type} application ${appNo} is waiting for review.`]
    );

    await client.query('COMMIT');

    const { rows } = await pool.query(`${FULL_APPLICATION_QUERY} WHERE a.id = $1`, [appId]);
    res.status(201).json(shapeApplication(rows[0]));
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  } finally {
    client.release();
  }
});

// PATCH /api/applications/:id/status  (admin only)
const STATUSES = ['submitted', 'processing', 'ready', 'released', 'rejected', 'needs_correction'];
const ALLOWED_NEXT = {
  submitted:  ['processing', 'rejected', 'needs_correction'],
  processing: ['ready', 'rejected', 'needs_correction'],
  ready:      ['released', 'rejected', 'needs_correction'],
  needs_correction: ['processing', 'rejected'],
  released:   [],
  rejected:   [],
};

router.patch('/:id/status', requireRole('admin', 'validator'), async (req, res) => {
  const { status, remarks, rfid_uid, old_card_surrendered } = req.body;
  const appId = Number(req.params.id);

  if (!Number.isInteger(appId)) {
    return res.status(400).json({ message: 'Invalid application id' });
  }
  if (!STATUSES.includes(status)) {
    return res.status(400).json({ message: 'Invalid status' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const appRes = await client.query(
      'SELECT * FROM applications WHERE id = $1 FOR UPDATE', [appId]
    );
    if (!appRes.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Application not found' });
    }
    const oldStatus = appRes.rows[0].status;

    // Photo capture may already move Processing applications to Ready. If a
    // staff queue is stale and repeats that action, acknowledge it without
    // duplicating status history or pickup notifications.
    if (oldStatus === status && status === 'ready') {
      await client.query('COMMIT');
      return res.json({ id: appId, status: oldStatus, unchanged: true });
    }

    if (!ALLOWED_NEXT[oldStatus]?.includes(status)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: `Cannot move from ${oldStatus} to ${status}` });
    }

    const cleanRemarks = typeof remarks === 'string' && remarks.trim().length > 0 ? remarks.trim() : null;
    if (['rejected', 'needs_correction'].includes(status) && !cleanRemarks) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        message: status === 'rejected' ? 'A rejection reason is required' : 'State what the student must correct'
      });
    }
    if ((status === 'ready' || status === 'released') && !appRes.rows[0].photo_file_id) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'Capture an official UPRESS photo before marking this application ready' });
    }
    if (status === 'processing' && appRes.rows[0].type === 'Replacement') {
      const report = await client.query(`SELECT reason, verification_status FROM reissuance_requests WHERE application_id=$1`, [appId]);
      if (/lost|stolen|damaged|unreadable|wear|broken/i.test(report.rows[0]?.reason || '') && report.rows[0]?.verification_status !== 'verified') {
        await client.query('ROLLBACK');
        return res.status(409).json({ message: 'Verify the physical ID at the UPRESS counter, collect the ₱150 cash fee, and record its Official Receipt number before processing this replacement.' });
      }
    }
    if (status === 'released' && appRes.rows[0].type === 'Replacement') {
      const report = await client.query('SELECT reason FROM reissuance_requests WHERE application_id=$1', [appId]);
      if (/damaged|unreadable|wear|broken/i.test(report.rows[0]?.reason || '') && old_card_surrendered !== true) {
        await client.query('ROLLBACK');
        return res.status(409).json({ message: 'Confirm that UPRESS collected the damaged physical ID before releasing its replacement.' });
      }
    }
    if (['ready', 'released'].includes(status) && appRes.rows[0].type === 'New ID') {
      const signature = await client.query('SELECT signature_file_id FROM student_profiles WHERE id = $1', [appRes.rows[0].student_id]);
      if (!signature.rows[0]?.signature_file_id) {
        await client.query('ROLLBACK');
        return res.status(409).json({ message: 'The student must submit a signature image before the ID back can be produced.' });
      }
    }

    let uid = null;
    if (status === 'released') {
      uid = typeof rfid_uid === 'string' ? rfid_uid.trim().toUpperCase() : '';
      if (!/^[0-9A-Z]{4,32}$/.test(uid)) {
        await client.query('ROLLBACK');
        return res.status(400).json({ message: 'Tap the blank card on the reader first' });
      }
      // A retired card's UID is released for reassignment; only live cards block reuse.
      const dup = await client.query(`
        SELECT 1 FROM cards
        WHERE rfid_uid = $1
          AND status NOT IN ('lost', 'damaged', 'expired', 'replaced', 'revoked')`, [uid]);
      if (dup.rows.length) {
        await client.query('ROLLBACK');
        return res.status(409).json({ message: 'This RFID card is already assigned to another ID' });
      }
    }

    await client.query(
      'UPDATE applications SET status = $1, remarks = COALESCE($2, remarks), updated_at = NOW() WHERE id = $3',
      [status, cleanRemarks, appId]
    );

    await client.query(
      `INSERT INTO status_history (application_id, from_status, to_status, changed_by, remarks)
       VALUES ($1, $2, $3, $4, $5)`,
      [appId, oldStatus, status, req.user.id, cleanRemarks]
    );
    await client.query(`INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details)
      VALUES ($1, 'application_status_changed', 'application', $2, $3)`,
    [req.user.id, appId, JSON.stringify({ from: oldStatus, to: status, remarks: cleanRemarks, rfid_uid: status === 'released' ? uid : null, old_card_surrendered: status === 'released' && Boolean(old_card_surrendered) })]);

    if (status === 'processing' && ['submitted', 'needs_correction'].includes(oldStatus)) {
      const shiftResult = await client.query(`SELECT rr.id, rr.original_card_id, rr.target_program, rr.target_year_level,
          rr.shift_cor_file_id, rr.reason, sp.program AS current_program
        FROM reissuance_requests rr JOIN student_profiles sp ON sp.id=$2
        WHERE rr.application_id=$1 AND rr.reason ILIKE '%ladderization%' FOR UPDATE`, [appId, appRes.rows[0].student_id]);
      const shift = shiftResult.rows[0];
      if (shift) {
        if (!shift.shift_cor_file_id || !shift.target_program || shift.target_year_level !== '3rd Year') {
          await client.query('ROLLBACK');
          return res.status(409).json({ message: 'A valid ladderization COR and target program are required before approval.' });
        }
        await client.query('UPDATE student_profiles SET program=$1, year_level=$2 WHERE id=$3', [shift.target_program, shift.target_year_level, appRes.rows[0].student_id]);
        if (shift.original_card_id) {
          await retireCardCredential(client, shift.original_card_id, req.user.id, 'ACT card retired after verified program ladderization');
          await client.query("UPDATE cards SET status='replaced' WHERE id=$1", [shift.original_card_id]);
        }
        await client.query(`INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details)
          VALUES ($1, 'student_program_updated', 'student', $2, $3::jsonb)`, [req.user.id, appRes.rows[0].student_id, JSON.stringify({ from: shift.current_program, to: shift.target_program, year_level: shift.target_year_level, application_id: appId })]);
      }
    }

    // release = handover = card goes live
    if (status === 'released') {
      const existing = await client.query('SELECT id FROM cards WHERE application_id = $1', [appId]);
      if (!existing.rows.length) {
        const app = appRes.rows[0];
        const sp = await client.query('SELECT student_number, program, college FROM student_profiles WHERE id = $1', [app.student_id]);
        const studentCode = sp.rows[0]?.student_number?.replace('-', '') || 'CRD';
        const facilityCodes = facilityCodesForStudent(sp.rows[0]?.program, sp.rows[0]?.college);
        const validUntil = new Date();
        validUntil.setMonth(validUntil.getMonth() + 5); // clock starts today, at handover

        // 1. retire old card(s)
        let oldIds = [];
        if (app.type === 'Replacement') {
          const rr = await client.query(
            'SELECT original_card_id, reason FROM reissuance_requests WHERE application_id = $1 FOR UPDATE', [appId]);
          const origId = rr.rows[0]?.original_card_id;
          if (origId) {
            const physical = /program shift|ladderization/i.test(rr.rows[0].reason) ? 'replaced' : /lost|stolen/i.test(rr.rows[0].reason) ? 'lost' : 'damaged';
            await client.query('UPDATE cards SET status = $1 WHERE id = $2', [physical, origId]);
            oldIds = [origId];
          }
        } else if (app.type === 'Renewal') {
          const rr = await client.query(
            'SELECT original_card_id, reason FROM reissuance_requests WHERE application_id = $1 FOR UPDATE', [appId]);
          const origId = rr.rows[0]?.original_card_id;
          const r = origId
            ? await client.query("UPDATE cards SET status = 'expired' WHERE id = $1 RETURNING id", [origId])
            : await client.query("UPDATE cards SET status = 'expired' WHERE student_id = $1 AND status = 'active' RETURNING id", [app.student_id]);
          oldIds = r.rows.map(x => x.id);
        }
        for (const id of oldIds) {
          // Revoke the old card and release its RFID UID for the new card.
          await retireCardCredential(client, id, req.user.id, 'Superseded by new card');
        }

        // 2. make new card, already active
        const cardNumber = `WMSU-${new Date().getFullYear()}-${studentCode}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const credentialRef = `CRD-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
        const card = await client.query(
          `INSERT INTO cards (student_id, application_id, card_number, credential_ref, rfid_uid,
                              status, access_status, access_activated_at, issue_date, valid_until)
           VALUES ($1, $2, $3, $4, $5, 'active', 'active', NOW(), CURRENT_DATE, $6) RETURNING id`,
          [
            app.student_id,
            appId,
            cardNumber,
            credentialRef,
            uid,
            validUntil.toISOString().split('T')[0],
          ]
        );
        const cardId = card.rows[0].id;

        // 3. default access: common facilities plus the labs required by the student's course
        await client.query(
          `INSERT INTO card_permissions (card_id, facility_id, valid_from, valid_until, is_active, granted_by)
           SELECT $1, id, CURRENT_DATE, $2, TRUE, $3 FROM facilities
           WHERE is_active = TRUE AND code = ANY($4::text[])
           ON CONFLICT (card_id, facility_id) DO UPDATE
             SET valid_from = EXCLUDED.valid_from,
                 valid_until = EXCLUDED.valid_until,
                 is_active = TRUE,
                 granted_by = EXCLUDED.granted_by`,
          [cardId, validUntil.toISOString().split('T')[0], req.user.id, facilityCodes]
        );

        // 4. log it
        await client.query(
          `INSERT INTO card_status_history (card_id, from_status, to_status, from_access_status, to_access_status, changed_by, reason)
           VALUES ($1, NULL, 'active', NULL, 'active', $2, 'Released and activated at handover')`,
          [cardId, req.user.id]
        );
      }
    }

    if (status === 'processing' && ['submitted', 'needs_correction'].includes(oldStatus)) {
      const recipient = await client.query(
        `SELECT sp.user_id FROM applications a JOIN student_profiles sp ON sp.id = a.student_id WHERE a.id = $1`, [appId]
      );
      const request = await client.query('SELECT reason, target_program, photo_choice FROM reissuance_requests WHERE application_id=$1', [appId]);
      const shift = request.rows[0]?.target_program;
      const message = shift
        ? `Your ${request.rows[0].reason} COR was verified. Your program is now ${shift}, 3rd Year. ${request.rows[0].photo_choice === 'old' ? 'Your replacement card is being prepared using your saved photo and signature.' : 'Please wait for UPRESS to schedule your new photo and signature.'}`
        : 'Your registration details are approved. UPRESS will schedule your ID photo appointment.';
      if (recipient.rows[0]) await client.query(
        `INSERT INTO notifications (user_id, application_id, message) VALUES ($1, $2, $3)`,
        [recipient.rows[0].user_id, appId, message]
      );
    }

    if (status === 'ready') {
      const recipient = await client.query(
        `SELECT sp.user_id FROM applications a JOIN student_profiles sp ON sp.id = a.student_id WHERE a.id = $1`, [appId]
      );
      if (recipient.rows[0]) {
        const request = await client.query('SELECT reason, target_program FROM reissuance_requests WHERE application_id=$1', [appId]);
        const reissue = request.rows[0];
        const readyMessage = reissue?.target_program
          ? `Your replacement ID showing ${reissue.target_program}, 3rd Year, is ready. Claim it at UPRESS and surrender your old ACT card.`
          : /lost|stolen|damaged|unreadable|wear|broken/i.test(reissue?.reason || '')
            ? `Your replacement ID is ready for pickup at UPRESS.${cleanRemarks ? ` Staff note: ${cleanRemarks}` : ''}`
            : `Ready for Pickup: your university ID is available at the registrar.${cleanRemarks ? ` Staff note: ${cleanRemarks}` : ''}`;
        await client.query(
          `INSERT INTO notifications (user_id, application_id, message)
           VALUES ($1, $2, $3)`,
          [recipient.rows[0].user_id, appId, readyMessage]
        );
      }
    }

    // Sync status with reissuance_requests if this is a replacement or renewal
    if (status === 'released') {
      const recipient = await client.query(
        `SELECT sp.user_id FROM applications a JOIN student_profiles sp ON sp.id = a.student_id WHERE a.id = $1`, [appId]
      );
      if (recipient.rows[0]) {
        await client.query(
          `INSERT INTO notifications (user_id, application_id, message)
           VALUES ($1, $2, $3)`,
          [recipient.rows[0].user_id, appId, 'Your university ID has been released and is now active. Claim it at the registrar.']
        );
      }
      await client.query(
        "UPDATE reissuance_requests SET status = 'released' WHERE application_id = $1",
        [appId]
      );
    } else if (status === 'rejected') {
      await client.query(
        "UPDATE reissuance_requests SET status = 'rejected' WHERE application_id = $1",
        [appId]
      );
    } else if (status === 'processing') {
      await client.query(
        "UPDATE reissuance_requests SET status = 'processing' WHERE application_id = $1",
        [appId]
      );
    }

    await client.query('COMMIT');

    const { rows } = await pool.query(`${FULL_APPLICATION_QUERY} WHERE a.id = $1`, [appId]);
    res.json(shapeApplication(rows[0]));
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  } finally {
    client.release();
  }
});

// PATCH /api/applications/:id/assign  (admin only)
// Official photographs are captured by authorised UPRESS staff, not uploaded by students.
router.patch('/:id/photo', requireRole('admin', 'validator'), async (req, res) => {
  const appId = Number(req.params.id);
  const fileId = Number(req.body.photo_file_id);
  if (!Number.isInteger(appId) || !Number.isInteger(fileId)) return res.status(400).json({ message: 'Invalid photo or application' });
  try {
    const file = await pool.query('SELECT id FROM uploaded_files WHERE id = $1 AND uploaded_by = $2 AND kind = $3', [fileId, req.user.id, 'id_photo']);
    if (!file.rows.length) return res.status(400).json({ message: 'Capture a valid staff photo first' });
    const updated = await pool.query(`UPDATE applications a SET photo_file_id = $1, updated_at = NOW()
      WHERE a.id = $2 AND EXISTS (
        SELECT 1 FROM student_profiles sp WHERE sp.id = a.student_id
          AND sp.photo_details_confirmed_at IS NOT NULL AND sp.photo_schedule_at IS NOT NULL
      ) RETURNING a.id`, [fileId, appId]);
    if (!updated.rows.length) return res.status(404).json({ message: 'Application not found' });
    const { rows } = await pool.query(`${FULL_APPLICATION_QUERY} WHERE a.id = $1`, [appId]);
    res.json(shapeApplication(rows[0]));
  } catch (err) { console.error(err); res.status(500).json({ message: 'Server error' }); }
});

router.patch('/:id/assign', requireRole('admin'), async (req, res) => {
  const { assigned_to } = req.body;
  const appId = Number(req.params.id);
  if (!Number.isInteger(appId)) {
    return res.status(400).json({ message: 'Invalid application id' });
  }
  try {
    const result = await pool.query(
      'UPDATE applications SET assigned_to = $1, updated_at = NOW() WHERE id = $2 RETURNING id',
      [assigned_to ? Number(assigned_to) : null, appId]
    );
    if (!result.rows.length) return res.status(404).json({ message: 'Application not found' });

    const { rows } = await pool.query(`${FULL_APPLICATION_QUERY} WHERE a.id = $1`, [appId]);
    res.json(shapeApplication(rows[0]));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// DELETE /api/applications/:id
router.delete('/:id', async (req, res) => {
  const appId = Number(req.params.id);
  if (!Number.isInteger(appId)) {
    return res.status(400).json({ message: 'Invalid application id' });
  }

  try {
    const { rows } = await pool.query('SELECT * FROM applications WHERE id = $1', [appId]);
    const app = rows[0];
    if (!app) {
      return res.status(404).json({ message: 'Application not found' });
    }

    if (req.user.role === 'student' && app.student_id !== req.user.profileId) {
      return res.status(403).json({ message: 'Access denied' });
    }

    if (app.status !== 'released' && app.status !== 'rejected') {
      return res.status(400).json({
        message: 'Only finished (released or rejected) applications can be deleted from tracking.'
      });
    }

    await pool.query('UPDATE applications SET deleted_at = NOW() WHERE id = $1', [appId]);
    res.json({ message: 'Application removed from tracking successfully', id: appId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

export default router;
