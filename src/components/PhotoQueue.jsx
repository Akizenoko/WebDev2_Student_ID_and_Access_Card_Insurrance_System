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

  return <section className="surface photo-queue">
    <div className="section-title"><div><p className="kicker">UPRESS PHOTO DESK</p><h2>Students awaiting ID photos</h2></div><Camera size={24} /></div>
    <p className="muted">Capture the official photo here. The student can apply for a New ID after it is saved.</p>
    {notice && <div className="portal-notice" role="status">{notice}</div>}
    {error && <div className="auth-error" role="alert">{error}</div>}
    {loading ? <p className="muted">Loading students…</p> : students.length === 0 ? <p className="muted">No students are waiting for a photo.</p> :
      <div className="photo-queue-list">{students.map(student => <button type="button" key={student.id} className={selected?.id === student.id ? 'photo-queue-row selected' : 'photo-queue-row'} onClick={() => setSelected(student)}><span><strong>{student.first_name} {student.last_name}</strong><small>{student.student_number} · {student.email}</small></span><span>Capture photo</span></button>)}</div>}
    {selected && <div className="photo-queue-capture"><h3>{selected.first_name} {selected.last_name}</h3><p className="muted">Confirm the student number: <strong>{selected.student_number}</strong>.</p><StaffPhotoCapture key={selected.id} studentId={selected.id} onSaved={saved} /></div>}
  </section>;
}
