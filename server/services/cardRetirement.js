// A verified lost/damaged card is worthless: its electronic access is revoked
// and its RFID UID is released so the same physical blank card can be issued
// again on a different ID record.

export const TERMINAL_CARD_STATUSES = ['lost', 'damaged', 'replaced', 'expired', 'revoked'];

export async function retireCardCredential(db, cardId, actorId, reason, { log = true } = {}) {
  const { rows } = await db.query(
    'SELECT id, rfid_uid, retired_rfid_uid, status, access_status FROM cards WHERE id = $1',
    [cardId]
  );
  const card = rows[0];
  if (!card) return null;

  const uid = card.rfid_uid || null;
  const alreadyRevoked = card.access_status === 'revoked';

  // Keep the old UID for the audit trail, but free the UNIQUE rfid_uid column.
  await db.query(
    `UPDATE cards
        SET retired_rfid_uid = COALESCE(retired_rfid_uid, rfid_uid),
            rfid_uid = NULL,
            access_status = 'revoked'
      WHERE id = $1`,
    [cardId]
  );
  await db.query('UPDATE card_permissions SET is_active = FALSE WHERE card_id = $1', [cardId]);

  if (log && (uid || !alreadyRevoked)) {
    await db.query(
      `INSERT INTO card_status_history
         (card_id, from_status, to_status, from_access_status, to_access_status, changed_by, reason)
       VALUES ($1, $2, $3, $4, 'revoked', $5, $6)`,
      [cardId, card.status, card.status, card.access_status, actorId,
        `${reason || 'Card retired'}${uid ? `; RFID UID ${uid} released for reassignment` : ''}`]
    );
  }

  return { retired_uid: uid, released: Boolean(uid) };
}
