import { useState } from 'react';

export default function StaffSetup({ user, onComplete, onSignOut }) {
  const [form, setForm] = useState({ full_name: '', email: '', password: '', confirm_password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async event => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const response = await fetch('/api/auth/me/complete-setup', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` }, body: JSON.stringify(form) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Could not complete account setup.');
      onComplete(data);
    } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  };
  return <div className="dialog-backdrop setup-backdrop"><form className="request-dialog" onSubmit={submit}><div className="dialog-header"><div><p className="kicker">FIRST SIGN IN · {user.profile?.employee_no}</p><h2>Complete Your Account Setup</h2></div></div><p className="muted">Add your contact email and create your personal password before entering the UPRESS workspace.</p>{error && <div className="auth-error" role="alert">{error}</div>}<label className="input-group"><span>Full name</span><input autoFocus value={form.full_name} onChange={e => setForm({ ...form, full_name: e.target.value })} required /></label><label className="input-group"><span>Active email</span><input type="email" autoComplete="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} required /></label><label className="input-group"><span>New password <em>Different from temporary password</em></span><input type="password" autoComplete="new-password" minLength={8} value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} required /></label><label className="input-group"><span>Confirm new password</span><input type="password" autoComplete="new-password" minLength={8} value={form.confirm_password} onChange={e => setForm({ ...form, confirm_password: e.target.value })} required /></label><div className="dialog-actions"><button type="button" className="button button-secondary" onClick={onSignOut}>Sign out</button><button className="button button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save and continue'}</button></div></form></div>;
}
