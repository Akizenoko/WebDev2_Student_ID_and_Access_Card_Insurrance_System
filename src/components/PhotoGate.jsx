import { Camera, RefreshCw, LogOut } from 'lucide-react';

export default function PhotoGate({ checking, error, onCheck, onSignOut }) {
  return <div className="photo-gate-backdrop">
    <section className="photo-gate-dialog" role="dialog" aria-modal="true" aria-labelledby="photo-gate-title">
      <div className="photo-gate-icon"><Camera size={30} /></div>
      <p className="kicker">REQUIRED FIRST STEP</p>
      <h2 id="photo-gate-title">Take your ID photo at UPRESS</h2>
      <p>Visit UPRESS so staff can take and save your official ID photo. You can use the dashboard and apply for a New ID after the photo is saved.</p>
      <p className="photo-gate-note">Keep this page open. It checks for your photo automatically.</p>
      {error && <div className="auth-error" role="alert">{error}</div>}
      <div className="photo-gate-actions"><button type="button" className="button button-primary" disabled={checking} onClick={onCheck}><RefreshCw size={17} />{checking ? 'Checking…' : 'Check photo status'}</button><button type="button" className="button button-secondary" onClick={onSignOut}><LogOut size={17} />Sign out</button></div>
    </section>
  </div>;
}
