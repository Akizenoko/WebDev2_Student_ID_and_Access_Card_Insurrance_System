import { useState } from 'react';
import { api } from '../services/api';

export default function ReplacementRequestModal({ cards, onClose, onCreated, initialReason = 'Damaged / unreadable ID' }) {
  const defaultCard = cards.find(card => card.card_type !== 'Access Card') || cards[0];
  const [cardId, setCardId] = useState(defaultCard?.id || '');
  const [reason, setReason] = useState(initialReason);
  const [photoChoice, setPhotoChoice] = useState('old');
  const [proof, setProof] = useState(null);
  const [dateLost, setDateLost] = useState('');
  const [circumstances, setCircumstances] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentReceipt, setPaymentReceipt] = useState(null);
  const firstProgram = cards[0]?.student?.program || '';
  const [targetProgram, setTargetProgram] = useState(/actnt|networking/i.test(firstProgram) ? 'BS Information Technology' : 'BS Computer Science');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmLost, setConfirmLost] = useState(false);
  const isShift = reason === 'Program Shift / Ladderization';
  const isLost = /lost|stolen/i.test(reason);
  const isDamaged = /damaged|unreadable|wear|broken/i.test(reason);
  const isCounterReplacement = isLost || isDamaged;
  const needsAffidavit = ['Lost physical ID', 'Stolen ID'].includes(reason);
  const selectedCard = cards.find(card => String(card.id) === String(cardId));
  const shiftTarget = /actnt|networking/i.test(selectedCard?.student?.program || '') ? 'BS Information Technology' : 'BS Computer Science';

  const validateSubmission = () => {
    if (!cardId && !isLost) { setError('Select the card you are reporting.'); return false; }
    if (needsAffidavit && !dateLost) { setError('Enter the date the ID was lost. The affidavit and receipt are verified at UPRESS.'); return false; }
    if (!isLost && !proof) { setError(isShift ? 'Upload your current 3rd-Year COR.' : 'Upload a clear photo of your damaged ID.'); return false; }
    return true;
  };

  const chooseDocument = event => {
    const file = event.target.files?.[0];
    if (!file) return;
    const allowed = needsAffidavit || isShift ? ['application/pdf', 'image/png', 'image/jpeg'] : ['image/png', 'image/jpeg'];
    const maxBytes = needsAffidavit || isShift ? 5 * 1024 * 1024 : 2 * 1024 * 1024;
    if (!allowed.includes(file.type) || file.size > maxBytes) {
      setError(needsAffidavit || isShift ? 'Choose a PDF, PNG, or JPEG up to 5 MB.' : 'Choose a PNG or JPEG photo of the damage up to 2 MB.');
      event.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setProof({ data: reader.result, name: file.name });
    reader.readAsDataURL(file);
    setError('');
  };

  const choosePaymentReceipt = event => {
    const file = event.target.files?.[0];
    if (!file) return setPaymentReceipt(null);
    if (!['application/pdf', 'image/png', 'image/jpeg'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setError('Choose a PDF, PNG, or JPEG payment confirmation up to 5 MB.');
      event.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setPaymentReceipt({ data: reader.result, name: file.name });
    reader.readAsDataURL(file);
    setError('');
  };

  const submitRequest = async () => {
    if (!validateSubmission()) return;
    setBusy(true);
    setError('');
    try {
      const file = proof ? await api.uploadFile({ kind: isShift ? 'cor' : needsAffidavit ? 'affidavit_of_loss' : 'proof_of_loss', storage_path: proof.data, original_name: proof.name }) : null;
      let paymentFileId;
      if (paymentReceipt) {
        const receipt = await api.uploadFile({ kind: 'payment_receipt', storage_path: paymentReceipt.data, original_name: paymentReceipt.name });
        paymentFileId = receipt.id;
      }
      const created = await api.createReissuance({
        original_card_id: cardId ? Number(cardId) : undefined, reason, proof_file_id: file?.id, photo_choice: photoChoice,
        target_program: isShift ? targetProgram : undefined,
        target_year_level: isShift ? '3rd Year' : undefined,
        date_lost: needsAffidavit ? dateLost : undefined,
        circumstances,
        payment_reference: paymentReference,
        payment_file_id: paymentFileId,
      });
      await onCreated(created.application, reason);
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  };

  const submit = async event => {
    event.preventDefault();
    setError('');
    if (!validateSubmission()) return;
    if (isCounterReplacement) { setConfirmLost(true); return; }
    await submitRequest();
  };

  return <div className="dialog-backdrop" onMouseDown={onClose}>
    <form className="request-dialog replacement-dialog" noValidate onMouseDown={event => event.stopPropagation()} onSubmit={submit}>
      <div className="dialog-header"><div><p className="kicker">ID REISSUANCE</p><h2>{isShift ? 'Program update & reissuance' : 'Request a replacement'}</h2></div><button type="button" className="dialog-close" aria-label="Close" onClick={onClose}>×</button></div>
      <p className="replacement-intro">{isShift ? 'Keep your existing account and student number. UPRESS will verify your new 3rd-Year COR before updating your program and issuing a replacement ID.' : isLost ? 'Report the loss now to immediately freeze your ID and RFID access. You will receive an application number and instructions for your UPRESS visit.' : isDamaged ? 'Upload a clear photo of the damaged ID. Submitting freezes the card and RFID access; bring the physical ID and ₱150 cash to UPRESS.' : 'Tell us what happened to your ID. The validation desk will review your request and supporting document.'}</p>
      {error && <div className="auth-error" role="alert">{error}</div>}
      {!isLost && <p className="kicker replacement-form-kicker">CARD AND REQUEST DETAILS</p>}
      <div className="replacement-fields">
{!isLost && <label className="input-group"><span>ID to replace</span><select value={cardId} onChange={event => { setCardId(event.target.value); const card = cards.find(item => String(item.id) === event.target.value); setTargetProgram(/actnt|networking/i.test(card?.student?.program || '') ? 'BS Information Technology' : 'BS Computer Science'); }} required>{cards.map(card => <option key={card.id} value={card.id}>{card.card_number} · {card.card_type || card.status}</option>)}</select></label>}
        <label className="input-group"><span>Report type</span><select value={reason} onChange={event => { setReason(event.target.value); setProof(null); }} required><option>Damaged / unreadable ID</option><option>Lost physical ID</option><option>Stolen ID</option><option>Program Shift / Ladderization</option></select><small>Lost or stolen is recorded automatically as the report reason. No written explanation or affidavit upload is needed online.</small></label>
        {needsAffidavit && <label className="input-group"><span>Date the ID was lost or stolen <em>Required</em></span><input type="date" value={dateLost} onChange={event => setDateLost(event.target.value)} max={new Date().toISOString().slice(0, 10)} required /></label>}
        {isShift && <><label className="input-group"><span>New degree program</span><select value={targetProgram} onChange={event => setTargetProgram(event.target.value)}><option value={shiftTarget}>{shiftTarget}</option></select></label><label className="input-group"><span>New year level</span><input value="3rd Year" readOnly /></label></>}
        {!isCounterReplacement && <label className="input-group replacement-circumstances"><span>Circumstances <em>Optional</em></span><textarea rows="2" value={circumstances} onChange={event => setCircumstances(event.target.value)} placeholder="Briefly describe how it happened" /></label>}
      </div>
      {needsAffidavit && <div className="replacement-document"><div className="replacement-document-icon">INFO</div><div><strong>No affidavit upload is needed online</strong><p>Enter the date the ID was lost above. Bring your sealed Affidavit of Loss and ₱150 cash to UPRESS for in-person verification.</p></div></div>}
      {!isLost && <section className="replacement-required-document" aria-label="Required supporting document"><p className="kicker">REQUIRED DOCUMENT</p><label className="input-group replacement-upload"><span>{isShift ? 'Upload your current 3rd-Year COR' : 'Upload a photo of your damaged ID'} <em>{isShift ? 'PDF, PNG, or JPEG · up to 5 MB' : 'PNG or JPEG · up to 2 MB'}</em></span><input key={isShift ? 'cor' : 'damage'} type="file" accept={isShift ? 'application/pdf,image/png,image/jpeg' : 'image/png,image/jpeg'} onChange={chooseDocument} required /><small>{proof ? `Attached: ${proof.name}` : isShift ? 'Choose the official COR showing your new program and year level.' : 'Choose a clear photo showing the damage to your physical ID.'}</small></label></section>}
      {!isShift && !isCounterReplacement && <div className="replacement-payment"><label className="input-group"><span>Payment reference <em>Optional</em></span><input value={paymentReference} onChange={event => setPaymentReference(event.target.value)} placeholder="e.g. OPC-2026-00123" /></label><label className="input-group replacement-upload"><span>Payment confirmation <em>PDF, PNG, or JPEG · up to 5 MB</em></span><input type="file" accept="application/pdf,image/png,image/jpeg" onChange={choosePaymentReceipt} /><small>{paymentReceipt ? `Attached: ${paymentReceipt.name}` : 'Attach your official receipt if you have it.'}</small></label></div>}
      <fieldset className="photo-choice"><legend>{isShift ? 'Photo and signature' : 'Photo on replacement ID'}</legend><label><input type="radio" name="photoChoice" value="old" checked={photoChoice === 'old'} onChange={() => setPhotoChoice('old')} /> Reuse my current photo and signature</label><label><input type="radio" name="photoChoice" value="new" checked={photoChoice === 'new'} onChange={() => setPhotoChoice('new')} /> Take a new photo and signature at UPRESS</label>{photoChoice === 'new' && <small>UPRESS will schedule you and capture your photo and signature.</small>}</fieldset>
      <div className="dialog-actions"><button type="button" className="button button-secondary" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={busy || (!cardId && !isLost)}>{busy ? 'Submitting…' : isLost ? 'Report lost ID' : isDamaged ? 'Report damaged ID' : isShift ? 'Submit program update' : 'Submit replacement request'}</button></div>
    </form>
    {confirmLost && <div className="dialog-backdrop" onMouseDown={event => { event.stopPropagation(); if (event.target === event.currentTarget) setConfirmLost(false); }} onClick={event => event.stopPropagation()}><section className="request-dialog" onMouseDown={event => event.stopPropagation()}><div className="dialog-header"><div><p className="kicker">{isLost ? 'LOST ID REPORT' : 'DAMAGED ID REPORT'}</p><h2>{isLost ? 'Are you sure your ID is lost?' : 'Confirm damaged ID report'}</h2></div><button type="button" className="dialog-close" onClick={() => setConfirmLost(false)}>×</button></div><p>Confirming immediately freezes your current ID and RFID access. {isLost ? 'No affidavit upload, receipt number, or written explanation is needed online. UPRESS staff verifies the sealed affidavit and records the OR number face to face.' : 'Your uploaded damage photo will be reviewed at UPRESS.'}</p><ol>{isLost ? <><li>Go to the College of Law to get a sealed Affidavit of Loss.</li><li>Bring your application number, sealed affidavit, and ₱150 cash to UPRESS.</li></> : <li>Bring your application number, damaged physical ID, and ₱150 cash to UPRESS for counter verification.</li>}</ol>{error && <div className="auth-error" role="alert">{error}</div>}<div className="dialog-actions"><button type="button" className="button button-secondary" onClick={() => setConfirmLost(false)}>Go back</button><button type="button" className="button button-primary" disabled={busy} onClick={submitRequest}>{busy ? 'Submitting…' : 'Confirm and freeze ID'}</button></div></section></div>}
  </div>;
}
