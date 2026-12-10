import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import '../style/upress-capture.css';

export default function StaffPhotoCapture({ applicationId, studentId, onSaved }) {
  const videoRef = useRef(null);
  const signatureRef = useRef(null);
  const drawingRef = useRef(false);
  const streamRef = useRef(null);
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [hasSignature, setHasSignature] = useState(false);

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
  };
  useEffect(() => stopCamera, []);

  const startCamera = async () => {
    try {
      setError('');
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 600, height: 750, facingMode: 'user' }, audio: false });
      streamRef.current = stream;
      videoRef.current.srcObject = stream;
    } catch {
      setError('Camera access was not granted. Check the connected camera and browser permission.');
    }
  };
  const takePhoto = () => {
    const video = videoRef.current;
    if (!video?.videoWidth) return setError('Start the camera before taking a photo.');
    const canvas = document.createElement('canvas');
    canvas.width = 600; canvas.height = 750;
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    setPreview(canvas.toDataURL('image/jpeg', 0.85));
    stopCamera();
  };
  const save = async () => {
    if (!preview || (studentId && !hasSignature)) return;
    try {
      setSaving(true); setError('');
      const file = await api.uploadFile({ kind: 'id_photo', storage_path: preview, original_name: `UPRESS-${applicationId || studentId}.jpg` });
      if (studentId) {
        const signature = await api.uploadFile({ kind: 'signature', storage_path: signatureRef.current.toDataURL('image/png'), original_name: `UPRESS-signature-${studentId}.png` });
        await api.saveStudentCapture(studentId, applicationId, file.id, signature.id);
      } else await api.setApplicationPhoto(applicationId, file.id);
      onSaved?.();
    } catch (err) { setError(err.message || 'Unable to save the photo.'); }
    finally { setSaving(false); }
  };
  const point = event => { const rect = signatureRef.current.getBoundingClientRect(); return { x: (event.clientX - rect.left) * signatureRef.current.width / rect.width, y: (event.clientY - rect.top) * signatureRef.current.height / rect.height }; };
  const startSignature = event => { const canvas = signatureRef.current; const context = canvas.getContext('2d'); const p = point(event); drawingRef.current = true; canvas.setPointerCapture(event.pointerId); context.beginPath(); context.moveTo(p.x, p.y); setHasSignature(true); };
  const moveSignature = event => { if (!drawingRef.current) return; const p = point(event); const context = signatureRef.current.getContext('2d'); context.lineWidth = 3; context.lineCap = 'round'; context.strokeStyle = '#14223b'; context.lineTo(p.x, p.y); context.stroke(); };
  const endSignature = () => { drawingRef.current = false; };
  const clearSignature = () => { const canvas = signatureRef.current; canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height); setHasSignature(false); };

  return <div className="staff-capture">
    <strong>UPRESS official photo capture</strong>
    <p>Capture a current ID photo from the connected camera. Students cannot provide this photo.</p>
    {error && <div className="capture-error">{error}</div>}
    {preview ? <img className="capture-preview" src={preview} alt="Captured student" /> : <video ref={videoRef} autoPlay playsInline className="capture-preview" />}
    {studentId && <div className="signature-capture"><strong>Student signature</strong><p>Have the student sign on the drawing tablet.</p><canvas ref={signatureRef} width={600} height={180} aria-label="Student signature canvas" onPointerDown={startSignature} onPointerMove={moveSignature} onPointerUp={endSignature} onPointerCancel={endSignature} /><button type="button" className="btn-secondary" onClick={clearSignature}>Clear signature</button></div>}
    <div className="capture-actions">
      {!preview && <button type="button" className="btn-outline" onClick={startCamera}>Open camera</button>}
      {!preview && <button type="button" className="btn-primary" onClick={takePhoto}>Capture photo</button>}
      {preview && <button type="button" className="btn-secondary" onClick={() => setPreview('')}>Retake</button>}
      {preview && <button type="button" className="btn-primary" disabled={saving || (studentId && !hasSignature)} onClick={save}>{saving ? 'Saving…' : studentId ? 'Save photo and signature' : 'Save official photo'}</button>}
    </div>
  </div>;
}
