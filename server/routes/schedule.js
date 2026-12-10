import express from 'express';
import pool from '../db/pool.js';

const router = express.Router();
const ruleSelect = `SELECT opens_at, closes_at, slot_minutes, max_students_per_slot, updated_at FROM upress_schedule_rules WHERE id=1`;

router.get('/rules', async (req, res) => {
  try { const { rows } = await pool.query(ruleSelect); res.json(rows[0]); }
  catch (error) { console.error(error); res.status(500).json({ message: 'Could not load UPRESS schedule rules.' }); }
});

router.patch('/rules', async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ message: 'Admin access required.' });
  const { opens_at, closes_at, slot_minutes, max_students_per_slot } = req.body || {};
  const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!timePattern.test(opens_at) || !timePattern.test(closes_at) || opens_at >= closes_at) return res.status(400).json({ message: 'Enter a valid opening and closing time.' });
  if (!Number.isInteger(slot_minutes) || slot_minutes < 5 || slot_minutes > 180 || !Number.isInteger(max_students_per_slot) || max_students_per_slot < 1 || max_students_per_slot > 500) return res.status(400).json({ message: 'Slot length must be 5–180 minutes and capacity 1–500 students.' });
  try {
    const { rows } = await pool.query(`UPDATE upress_schedule_rules SET opens_at=$1, closes_at=$2, slot_minutes=$3, max_students_per_slot=$4, updated_by=$5, updated_at=NOW() WHERE id=1 RETURNING opens_at, closes_at, slot_minutes, max_students_per_slot, updated_at`, [opens_at, closes_at, slot_minutes, max_students_per_slot, req.user.id]);
    await pool.query(`INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details) VALUES ($1, 'upress_schedule_rules_updated', 'schedule', 1, $2::jsonb)`, [req.user.id, JSON.stringify(rows[0])]);
    res.json(rows[0]);
  } catch (error) { console.error(error); res.status(500).json({ message: 'Could not save UPRESS schedule rules.' }); }
});

export default router;
