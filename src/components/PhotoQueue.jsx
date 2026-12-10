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
    try {
      setError('');
      setStudents(await api.getStudentsAwaitingPhoto());
    } catch (reason) {
      setError(reason.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { const timer = setTimeout(load, 0); return () => clearTimeout(timer); }, []);

  const saved = async () => {
    setNotice(`Official photo saved for ${selected.first_name} ${selected.last_name}.`);
    setSelected(null);
    await load();
  };

  const schedule = async student => {
    if (!appointment) return;
    setSavingAppointment(true);
    try {
      await api.scheduleStudentPhoto(student.id, appointment);
      setNotice(`Photo appointment assigned to ${student.first_name} ${student.last_name}.`);
      setAppointment('');
      await load();
    } catch (reason) { setError(reason.message); }
    finally { setSavingAppointment(false); }
  };

  return <section className="surface photo-queue">
    <div className="section-title"><div><p className="kicker">UPRESS PHOTO DESK</p><h2>Students awaiting ID photos</h2></div><Camera size={24} /></div>
    <p className="muted">Approved students appear here for appointment scheduling and official photo capture.</p>
    {notice && <div className="portal-notice" role="status">{notice}</div>}
    {error && <div className="auth-error" role="alert">{error}</div>}
    {loading ? <p className="muted">Loading students…</p> : students.length === 0 ? <p className="muted">No students are waiting for a photo.</p> :
      <div className="photo-queue-list">{students.map(student => <div key={student.id} className="photo-queue-row"><span><strong>{student.first_name} {student.last_name}</strong><small>{student.student_number} · {student.email}</small><small>{student.photo_schedule_at ? `Appointment: ${new Date(student.photo_schedule_at).toLocaleString('en-PH')}` : 'No appointment assigned'}</small></span><input aria-label={`Photo appointment for ${student.first_name}`} type="datetime-local" value={selected?.id === student.id ? appointment : ''} onFocus={() => setSelected(student)} onChange={event => { setSelected(student); setAppointment(event.target.value); }} /><button type="button" className="button button-secondary" disabled={!appointment || savingAppointment || selected?.id !== student.id} onClick={() => schedule(student)}>{savingAppointment ? 'Saving…' : 'Assign'}</button><button type="button" className="button button-compact" onClick={() => setSelected(student)}>Capture photo</button></div>)}</div>}
    {selected && <div className="photo-queue-capture"><h3>{selected.first_name} {selected.last_name}</h3><p className="muted">Confirm the student number: <strong>{selected.student_number}</strong>.</p><StaffPhotoCapture key={selected.id} studentId={selected.id} onSaved={saved} /></div>}
  </section>;
}
