import { useEffect, useState } from 'react';
import AuthPortal from './components/AuthPortal';
import PortalDashboard from './components/PortalDashboard';
import PhotoGate from './components/PhotoGate';
import { api } from './services/api';
import './style/portal.css';
import './style/photo-gate.css';
import './style/upress-capture.css';
import StaffSetup from './components/StaffSetup';
import LogoutConfirmModal from './components/LogoutConfirmModal';

export default function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  const [checkingPhoto, setCheckingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [logoutOpen, setLogoutOpen] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem('wmsu_auth_user');
    if (!saved) {
      const timer = setTimeout(() => setReady(true), 0);
      return () => clearTimeout(timer);
    }
    try {
      const stored = JSON.parse(saved);
      fetch('/api/auth/me', { headers: { Authorization: `Bearer ${stored.token}` } })
        .then(r => r.ok ? r.json() : Promise.reject())
        .then(current => setUser({ ...current, token: stored.token }))
        .catch(() => localStorage.removeItem('wmsu_auth_user'))
        .finally(() => setTimeout(() => setReady(true), 0));
    } catch {
      localStorage.removeItem('wmsu_auth_user');
      const timer = setTimeout(() => setReady(true), 0);
      return () => clearTimeout(timer);
    }
  }, []);

  const signIn = (nextUser) => { localStorage.setItem('wmsu_auth_user', JSON.stringify(nextUser)); setUser(nextUser); };
  const signOut = () => { localStorage.removeItem('wmsu_auth_user'); setUser(null); };
  const requestSignOut = () => setLogoutOpen(true);

  const photoGate = user?.role === 'student' && user.profile?.photo_required === true;
  useEffect(() => {
    if (!photoGate) return undefined;
    let active = true;
    const timer = setInterval(async () => {
      try {
        const current = await api.getCurrentUser();
        if (active && !current.profile?.photo_required) {
          const updated = { ...current, token: user.token };
          localStorage.setItem('wmsu_auth_user', JSON.stringify(updated));
          setUser(updated);
        }
      } catch { /* Manual status check shows errors. */ }
    }, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [photoGate, user?.token]);

  const checkPhoto = async () => {
    setCheckingPhoto(true);
    setPhotoError('');
    try {
      const current = await api.getCurrentUser();
      if (current.profile?.photo_required) setPhotoError('UPRESS has not saved your photo yet. Please ask staff to capture it.');
      else {
        const updated = { ...current, token: user.token };
        localStorage.setItem('wmsu_auth_user', JSON.stringify(updated));
        setUser(updated);
      }
    } catch (error) { setPhotoError(error.message); }
    finally { setCheckingPhoto(false); }
  };

  if (!ready) return <div className="app-loading">Loading secure portal…</div>;
  return user ? <><div inert={photoGate || user.setupRequired}><PortalDashboard user={user} onSignOut={signOut} /></div>{photoGate && <PhotoGate checking={checkingPhoto} error={photoError} onCheck={checkPhoto} onSignOut={requestSignOut} />}{user.setupRequired && <StaffSetup user={user} onComplete={signIn} onSignOut={requestSignOut} />}<LogoutConfirmModal isOpen={logoutOpen} currentUser={user} onClose={() => setLogoutOpen(false)} onConfirm={signOut} /></> : <AuthPortal onSignIn={signIn} />;
}
