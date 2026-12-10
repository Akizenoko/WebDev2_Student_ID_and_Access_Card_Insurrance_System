import { useEffect, useState } from 'react';
import { Camera } from 'lucide-react';
import { api } from '../services/api';
import StaffPhotoCapture from './StaffPhotoCapture';

export default function PhotoQueue() {
  const [students, setStudents] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [appointment, setAppointment] = useState('');
  const [savingAppointment, setSavingAppointment] = useState(false);

  const load = async () => {
    try { setError(''); setStudents(await api.getStudentsAwaitingPhoto()); }
    catch (reason) { setError(reason.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { const timer = setTimeout(load, 0); return () => clearTimeout(timer); }, []);

  const saved = async () => {
    setNotice(`Official photo saved for ${selected.first_name} ${selected.last_name}.`);
    setSelected(null);
    await load();
  };
  const openConfirmation = student => { setSelected(student); setAppointment(''); setError(''); };
  const confirmDetails = async event => {
    event.preventDefault();
    if (!selected || !appointment) return;
    setSavingAppointment(true);
    try {
      await api.scheduleStudentPhoto(selected.id, appointment, selected.application_id);
      const fullName = `${selected.first_name} ${selected.last_name}`;
      setNotice(`Details confirmed and UPRESS appointment scheduled for ${fullName}. The student has been notified.`);
      setSelected(null); setAppointment(''); await load();
    } catch (reason) { setError(reason.message); }
    finally { setSavingAppointment(false); }
  };

  return <section className="surface photo-queue">
    <div className="section-title"><div><p className="kicker">UPRESS PHOTO DESK</p><h2>Students awaiting ID photos</h2></div><Camera size={24} /></div>
    <p className="muted">Review and confirm each student’s details, then schedule their UPRESS visit. Photo capture becomes available after confirmation.</p>
    {notice && <div className="portal-notice" role="status">{notice}</div>}
    {error && <div className="auth-error" role="alert">{error}</div>}
    {loading ? <p className="muted">Loading students…</p> : students.length === 0 ? <p className="muted">No students are waiting for a photo.</p> :
      <div className="photo-queue-list">{students.map(student => <div key={student.application_id} className="photo-queue-row"><span><strong>{student.first_name} {student.last_name}</strong><small>{student.student_number} · {student.email}</small><small>{student.reissue_reason ? `Program update to ${student.target_program}, ${student.target_year_level}` : `${student.program} · ${student.year_level}`}</small><small>{student.reissue_reason ? `Program update: ${student.program} → pending COR verification` : `${student.program} · ${student.year_level}`}</small><small>{student.photo_schedule_at ? `Appointment: ${new Date(student.photo_schedule_at).toLocaleString('en-PH')}` : 'Details need confirmation and an appointment'}</small></span>{student.photo_details_confirmed_at && student.photo_schedule_at ? <button type="button" className="button button-compact" onClick={() => setSelected(student)}>Capture photo</button> : <button type="button" className="button button-secondary" onClick={() => openConfirmation(student)}>Confirm details</button>}</div>)}</div>}
    {selected && (selected.photo_details_confirmed_at && selected.photo_schedule_at ? <div className="photo-queue-capture"><h3>{selected.first_name} {selected.last_name}</h3><p className="muted">Appointment: {new Date(selected.photo_schedule_at).toLocaleString('en-PH')}</p><StaffPhotoCapture key={selected.application_id} applicationId={selected.application_id} studentId={selected.id} onSaved={saved} /></div> : <div className="dialog-backdrop" onMouseDown={() => !savingAppointment && setSelected(null)}><form className="request-dialog" onSubmit={confirmDetails} onMouseDown={event => event.stopPropagation()}><div className="dialog-header"><div><p className="kicker">DETAILS REVIEW</p><h2>Confirm student details</h2></div><button type="button" className="dialog-close" disabled={savingAppointment} onClick={() => setSelected(null)}>×</button></div><div className="review-grid">{[['Student name', `${selected.first_name} ${selected.last_name}`], ['Student number', selected.student_number], ['Email', selected.email], ['College', selected.college], ['Program', selected.program], ['Year level', selected.year_level], ['Requested program', selected.target_program], ['Requested year', selected.target_year_level], ['Guardian', selected.guardian_name], ['Relationship', selected.guardian_relationship], ['Guardian contact', selected.guardian_phone]].map(([label, value]) => <div key={label}><small>{label}</small><strong>{value || '—'}</strong></div>)}</div><label className="input-group"><span>UPRESS appointment <em>Required</em></span><input type="datetime-local" value={appointment} onChange={event => setAppointment(event.target.value)} required /></label>{error && <div className="auth-error" role="alert">{error}</div>}<p className="muted">Confirming sends the student a notification to proceed to UPRESS at the scheduled time.</p><div className="dialog-actions"><button type="button" className="button button-secondary" disabled={savingAppointment} onClick={() => setSelected(null)}>Cancel</button><button className="button button-primary" disabled={savingAppointment}>{savingAppointment ? 'Confirming…' : 'Confirm details & schedule'}</button></div></form></div>)}
  </section>;
}

