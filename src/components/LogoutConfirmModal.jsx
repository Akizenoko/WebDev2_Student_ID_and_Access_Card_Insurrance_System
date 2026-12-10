import { useEffect } from 'react';
import { LogOut } from 'lucide-react';

export default function LogoutConfirmModal({ isOpen, onClose, onConfirm, currentUser }) {
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const staff = currentUser?.role !== 'student';

  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <section className="request-dialog logout-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="logout-confirm-title" onMouseDown={event => event.stopPropagation()}>
        <div className="dialog-header">
          <div>
            <p className="kicker">{staff ? 'STAFF PORTAL' : 'STUDENT PORTAL'}</p>
            <h2 id="logout-confirm-title">Sign out of your account?</h2>
          </div>
          <button type="button" className="dialog-close" aria-label="Cancel" onClick={onClose}>×</button>
        </div>
        <p className="muted">
          You are signed in as <strong>{currentUser?.email}</strong>. You will need to sign in again to access the portal.
        </p>
        <div className="dialog-actions">
          <button type="button" className="button button-secondary" autoFocus onClick={onClose}>Cancel</button>
          <button type="button" className="button button-danger" onClick={onConfirm}><LogOut size={16} /> Sign out</button>
        </div>
      </section>
    </div>
  );
}
