import { useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Eye, EyeOff, Mail, ShieldCheck } from 'lucide-react';
import { api } from '../services/api';
import wmsuLogo from '../assets/wmsulogo.png';
import '../style/otp-fallback.css';

const programsByCollege = {
  'College of Computing Studies': ['BS Computer Science', 'BS Information Technology', 'ACTNT', 'ACTAD'],
  'College of Science and Mathematics': ['BS Chemistry', 'BS Biology', 'BS Physics'],
  'College of Engineering': ['BS Civil Engineering'],
  'College of Nursing': ['BS Nursing'],
  'College of Education': ['BS Secondary Education'],
  'College of Criminal Justice Education': ['BS Criminology'],
  'College of Liberal Arts': [],
  'College of Business Administration': [],
};
const colleges = Object.keys(programsByCollege);

export default function AuthPortal({ onSignIn }) {
  const [view, setView] = useState('login');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [notice, setNotice] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [login, setLogin] = useState({ identifier: '', password: '' });
  const [form, setForm] = useState({ first_name: '', middle_name: '', last_name: '', student_number: '', college: '', program: '', year_level: '1st Year', guardian_first_name: '', guardian_middle_name: '', guardian_last_name: '', guardian_relationship: '', guardian_phone: '', email: '', password: '', cor_image: '' });
  const [confirmPassword, setConfirmPassword] = useState('');
  const [otp, setOtp] = useState({ challenge: '', email: '', code: '' });
  const [resetId, setResetId] = useState('');
  const [resetState, setResetState] = useState({ challenge: '', email: '', code: '', password: '', confirmPassword: '', emailFallback: false, devOtp: '' });
  const update = (setter, current) => event => setter({ ...current, [event.target.name]: event.target.value });
  const changeCollege = event => {
    const college = event.target.value;
    const options = programsByCollege[college] || [];
    setForm(current => ({ ...current, college, program: options[0] || '' }));
  };
  const submitLogin = async event => {
    event.preventDefault(); setBusy(true); setMessage(''); setNotice('');
    try { onSignIn(await api.login(login.identifier, login.password)); }
    catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };
  const submitForgot = async event => {
    event.preventDefault(); setBusy(true); setMessage(''); setNotice('');
    try {
      const result = await api.requestPasswordReset(resetId);
      setResetState({
        challenge: result.challenge,
        email: result.email,
        code: '',
        password: '',
        confirmPassword: '',
        emailFallback: Boolean(result.emailFallback),
        devOtp: result.devOtp || '',
      });
      setView('reset');
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };
  const submitReset = async event => {
    event.preventDefault(); setMessage(''); setNotice('');
    if (resetState.password !== resetState.confirmPassword) {
      setMessage('Passwords do not match. Re-enter your new password.');
      return;
    }
    setBusy(true);
    try {
      const result = await api.resetPassword({
        challenge: resetState.challenge,
        code: resetState.code,
        password: resetState.password,
        confirm_password: resetState.confirmPassword,
      });
      setLogin(current => ({ ...current, identifier: resetId.trim() || current.identifier, password: '' }));
      setResetState({ challenge: '', email: '', code: '', password: '', confirmPassword: '', emailFallback: false, devOtp: '' });
      setNotice(result.message || 'Password updated. Sign in with your new password.');
      setView('login');
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };
  const submitRegister = async registration => {
    setMessage('');
    if (!/^[^\s@]+@wmsu\.edu\.ph$/i.test(registration.email.trim())) {
      setMessage('Use your @wmsu.edu.ph email address for verification.');
      return;
    }
    setBusy(true);
    try {
      const result = await api.register(registration);
      setOtp({ challenge: result.challenge, email: result.email, code: '', emailFallback: result.emailFallback, devOtp: result.devOtp });
      setView('otp');
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };
  const submitOtp = async event => {
    event.preventDefault(); setBusy(true); setMessage('');
    try { onSignIn(await api.verifyOtp(otp.challenge, otp.code)); }
    catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };
  const chooseCor = event => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 2 * 1024 * 1024) {
      setMessage('Use a PNG or JPEG COR image no larger than 2 MB.'); return;
    }
    const reader = new FileReader();
    reader.onload = () => setForm(current => ({ ...current, cor_image: reader.result }));
    reader.readAsDataURL(file);
  };

  return <main className="auth-screen">
    <aside className="auth-aside">
      <div className="auth-brand"><img src={wmsuLogo} alt="Western Mindanao State University" /><div><strong>WMSU</strong><span>ID & ACCESS SERVICES</span></div></div>
      <div className="auth-promise"><p className="kicker">STUDENT SERVICES PORTAL</p><h1>Your campus identity, made simple.</h1><p>Apply for your university ID, follow each review step, and manage campus access in one secure place.</p></div>
      <div className="auth-features"><span><CheckCircle2 /> Account and email verification</span><span><CheckCircle2 /> Live application updates</span><span><CheckCircle2 /> Secure card access requests</span></div>
    </aside>
    <section className="auth-content"><div className="auth-card">
      {view === 'otp' ? <OtpForm otp={otp} setOtp={setOtp} busy={busy} message={message} onSubmit={submitOtp} onBack={() => { setView('register'); setMessage(''); }} />
        : view === 'forgot' ? <ForgotPasswordForm identifier={resetId} setIdentifier={setResetId} busy={busy} message={message} onSubmit={submitForgot} onBack={() => { setView('login'); setMessage(''); }} />
        : view === 'reset' ? <ResetPasswordForm state={resetState} setState={setResetState} showPassword={showPassword} setShowPassword={setShowPassword} busy={busy} message={message} onSubmit={submitReset} onBack={() => { setView('forgot'); setMessage(''); }} />
        : <>
        <div className="auth-heading"><p className="kicker">{view === 'login' ? 'WELCOME' : 'NEW STUDENT ACCOUNT'}</p><h2>{view === 'login' ? 'Sign in to your portal' : 'Create your account'}</h2><p>{view === 'login' ? 'Use your registered email and password to continue.' : 'Use your @wmsu.edu.ph email, then verify it to create your account.'}</p></div>
        {notice && view === 'login' && <div className="portal-notice" role="status" style={{ margin: '0 0 16px' }}><span>{notice}</span></div>}
        {message && <div className="auth-error" role="alert">{message}</div>}
        {view === 'login' ? <>
          <form className="auth-form" onSubmit={submitLogin}>
            <Input label="Email or employee number" name="identifier" type="text" value={login.identifier} onChange={update(setLogin, login)} autoComplete="username" required />
            <Password value={login.password} onChange={update(setLogin, login)} show={showPassword} setShow={setShowPassword} />
            <button className="button button-primary" disabled={busy}>{busy ? 'Signing in…' : <>Sign in <ArrowRight size={17} /></>}</button>
          </form>
          <div style={{ marginTop: '16px' }}>
            <button className="text-button" type="button" onClick={() => { setResetId(login.identifier); setMessage(''); setNotice(''); setView('forgot'); }}>Forgot password?</button>
          </div>
        </> : <RegistrationForm form={form} setForm={setForm} colleges={colleges} programsByCollege={programsByCollege} changeCollege={changeCollege} update={update} confirmPassword={confirmPassword} setConfirmPassword={setConfirmPassword} showPassword={showPassword} setShowPassword={setShowPassword} chooseCor={chooseCor} busy={busy} onSubmit={submitRegister} />}
        <button className="auth-switch" type="button" style={view === 'login' ? { marginTop: '14px' } : undefined} onClick={() => { setView(view === 'login' ? 'register' : 'login'); setMessage(''); setNotice(''); }}>{view === 'login' ? 'New student? Create an account' : 'Already registered? Sign in'}</button>
      </>}
    </div></section>
  </main>;
}

function RegistrationForm({ form, setForm, colleges, programsByCollege, changeCollege, update, confirmPassword, setConfirmPassword, showPassword, setShowPassword, chooseCor, busy, onSubmit }) {
  const [step, setStep] = useState(1);
  const [confirmationChecked, setConfirmationChecked] = useState(false);
  const passwordMismatch = confirmationChecked && confirmPassword !== form.password;
  const submit = event => {
    event.preventDefault();
    if (step === 1) { setStep(2); return; }
    if (form.password !== confirmPassword) { setConfirmationChecked(true); return; }
    const guardian_name = [form.guardian_first_name, form.guardian_middle_name, form.guardian_last_name].map(name => name.trim()).filter(Boolean).join(' ');
    onSubmit({ ...form, guardian_name });
  };
  return <>
    <div className="registration-step-heading"><p className="kicker">STEP {step} OF 2</p><h3>{step === 1 ? 'Student details' : 'Guardian and account details'}</h3><p>{step === 1 ? 'Enter your name and current academic information.' : 'Add an emergency contact, account credentials, and your current COR.'}</p></div>
    <form className="auth-form" onSubmit={submit}>
      {step === 1 ? <>
        <div className="split-fields"><Input label="First name" name="first_name" value={form.first_name} onChange={update(setForm, form)} required /><Input label="Middle name (optional)" name="middle_name" value={form.middle_name} onChange={update(setForm, form)} /><Input label="Last name" name="last_name" value={form.last_name} onChange={update(setForm, form)} required /></div>
        <div className="split-fields"><Input label="Student number" name="student_number" placeholder="2026-00123" value={form.student_number} onChange={update(setForm, form)} required /><Select label="Year level" name="year_level" value={form.year_level} onChange={update(setForm, form)} options={['1st Year', '2nd Year', '3rd Year', '4th Year', 'Graduate / Post-Grad']} /></div>
        <Select label="College" name="college" value={form.college} onChange={changeCollege} options={colleges} placeholder="Select your college" required />
        <Select label="Degree program" name="program" value={form.program} onChange={update(setForm, form)} options={programsByCollege[form.college] || []} placeholder={form.college && !(programsByCollege[form.college] || []).length ? 'No programs listed for this college' : 'Select your degree program'} disabled={!form.college || !(programsByCollege[form.college] || []).length} required />
        <button className="button button-primary">Continue <ArrowRight size={17} /></button>
      </> : <>
        <div className="split-fields"><Input label="Guardian first name" name="guardian_first_name" value={form.guardian_first_name} onChange={update(setForm, form)} required /><Input label="Guardian middle name (optional)" name="guardian_middle_name" value={form.guardian_middle_name} onChange={update(setForm, form)} /><Input label="Guardian last name" name="guardian_last_name" value={form.guardian_last_name} onChange={update(setForm, form)} required /></div>
        <Input label="Relationship to student" name="guardian_relationship" value={form.guardian_relationship} onChange={update(setForm, form)} required />
        <Input label="Guardian / emergency contact number" name="guardian_phone" type="tel" value={form.guardian_phone} onChange={update(setForm, form)} required />
        <Input label="Verification email" name="email" type="email" placeholder="student@wmsu.edu.ph" value={form.email} onChange={update(setForm, form)} autoComplete="email" required />
        <Password value={form.password} onChange={update(setForm, form)} show={showPassword} setShow={setShowPassword} autoComplete="new-password" />
        <Input label="Confirm password" name="confirmPassword" type={showPassword ? 'text' : 'password'} autoComplete="new-password" required minLength="8" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} onBlur={() => { if (confirmPassword) setConfirmationChecked(true); }} aria-invalid={passwordMismatch} aria-describedby={passwordMismatch ? 'password-mismatch' : undefined} />
        {passwordMismatch && <div className="auth-error" id="password-mismatch" role="alert">Passwords do not match. Re-enter your password.</div>}
        <label className="input-group"><span>Current COR <em>PNG or JPEG, max. 2 MB</em></span><input className="file-input" type="file" accept="image/png,image/jpeg" onChange={chooseCor} required /><small>{form.cor_image ? 'COR document attached' : 'Attach your current Certificate of Registration'}</small></label>
        <div className="registration-actions"><button type="button" className="button button-secondary" onClick={() => setStep(1)}><ArrowLeft size={17} /> Back</button><button className="button button-primary" disabled={busy || !form.cor_image}>{busy ? 'Please wait…' : <>Create account <ArrowRight size={17} /></>}</button></div>
      </>}
    </form>
  </>;
}

function OtpForm({ otp, setOtp, busy, message, onSubmit, onBack }) {
  return <>
    <button className="back-button" type="button" onClick={onBack}><ArrowLeft size={16} /> Back to registration</button>
    <div className="auth-heading"><div className="verification-icon"><Mail size={26} /></div><p className="kicker">EMAIL VERIFICATION</p><h2>Check your inbox</h2><p>We sent a six digit code to <strong>{otp.email}</strong> to finish creating your account.</p></div>
    {otp.emailFallback && otp.devOtp && <div role="status" className="otp-demo-fallback"><strong>Email service is temporarily unavailable.</strong><p>Emergency verification code: <code>{otp.devOtp}</code></p><button className="button button-secondary" type="button" onClick={() => setOtp({ ...otp, code: otp.devOtp })}>Use this code</button></div>}
    {message && <div className="auth-error" role="alert">{message}</div>}
    <form className="auth-form" onSubmit={onSubmit}><label className="input-group"><span>Verification code</span><input className="otp-input" inputMode="numeric" autoComplete="one-time-code" maxLength="6" value={otp.code} onChange={event => setOtp({ ...otp, code: event.target.value.replace(/\D/g, '') })} placeholder="000000" autoFocus required /></label><button className="button button-primary" disabled={busy || otp.code.length !== 6}>{busy ? 'Verifying…' : <><ShieldCheck size={17} /> Verify and continue</>}</button></form>
  </>;
}

function ForgotPasswordForm({ identifier, setIdentifier, busy, message, onSubmit, onBack }) {
  return <>
    <button className="back-button" type="button" onClick={onBack}><ArrowLeft size={16} /> Back to sign in</button>
    <div className="auth-heading"><p className="kicker">ACCOUNT RECOVERY</p><h2>Reset your password</h2><p>Enter your registered email or employee number to receive a 6-digit verification code.</p></div>
    {message && <div className="auth-error" role="alert">{message}</div>}
    <form className="auth-form" onSubmit={onSubmit}>
      <Input label="Email or employee number" name="identifier" type="text" value={identifier} onChange={event => setIdentifier(event.target.value)} autoComplete="username" autoFocus required />
      <button className="button button-primary" disabled={busy || !identifier.trim()}>{busy ? 'Sending code…' : <>Send verification code <ArrowRight size={17} /></>}</button>
    </form>
  </>;
}

function ResetPasswordForm({ state, setState, showPassword, setShowPassword, busy, message, onSubmit, onBack }) {
  const [confirmationChecked, setConfirmationChecked] = useState(false);
  const passwordMismatch = confirmationChecked && state.confirmPassword !== state.password;
  return <>
    <button className="back-button" type="button" onClick={onBack}><ArrowLeft size={16} /> Back</button>
    <div className="auth-heading"><div className="verification-icon"><Mail size={26} /></div><p className="kicker">PASSWORD RESET</p><h2>Check your inbox</h2><p>We sent a six digit code to <strong>{state.email}</strong>. Enter it below with your new password.</p></div>
    {state.emailFallback && state.devOtp && <div role="status" className="otp-demo-fallback"><strong>Email service is temporarily unavailable.</strong><p>Emergency verification code: <code>{state.devOtp}</code></p><button className="button button-secondary" type="button" onClick={() => setState({ ...state, code: state.devOtp })}>Use this code</button></div>}
    {message && <div className="auth-error" role="alert">{message}</div>}
    <form className="auth-form" onSubmit={onSubmit}>
      <label className="input-group"><span>Verification code</span><input className="otp-input" inputMode="numeric" autoComplete="one-time-code" maxLength="6" value={state.code} onChange={event => setState({ ...state, code: event.target.value.replace(/\D/g, '') })} placeholder="000000" autoFocus required /></label>
      <label className="input-group"><span>New password <em>At least 8 characters</em></span><div className="password-field"><input name="password" type={showPassword ? 'text' : 'password'} value={state.password} onChange={event => setState({ ...state, password: event.target.value })} autoComplete="new-password" required minLength="8" /><button type="button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></label>
      <Input label="Confirm new password" name="confirmPassword" type={showPassword ? 'text' : 'password'} autoComplete="new-password" required minLength="8" value={state.confirmPassword} onChange={event => setState({ ...state, confirmPassword: event.target.value })} onBlur={() => { if (state.confirmPassword) setConfirmationChecked(true); }} aria-invalid={passwordMismatch} aria-describedby={passwordMismatch ? 'reset-password-mismatch' : undefined} />
      {passwordMismatch && <div className="auth-error" id="reset-password-mismatch" role="alert">Passwords do not match. Re-enter your new password.</div>}
      <button className="button button-primary" disabled={busy || state.code.length !== 6 || state.password.length < 8 || passwordMismatch}>{busy ? 'Updating…' : <><ShieldCheck size={17} /> Reset password</>}</button>
    </form>
  </>;
}

function Input({ label, ...props }) { return <label className="input-group"><span>{label}</span><input {...props} /></label>; }
function Select({ label, options, placeholder, ...props }) { return <label className="input-group"><span>{label}</span><select {...props}>{placeholder && <option value="">{placeholder}</option>}{options.map(option => <option value={option} key={option}>{option}</option>)}</select></label>; }
function Password({ value, onChange, show, setShow, autoComplete = 'current-password' }) { return <label className="input-group"><span>Password <em>At least 8 characters</em></span><div className="password-field"><input name="password" type={show ? 'text' : 'password'} value={value} onChange={onChange} autoComplete={autoComplete} required minLength="8" /><button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></label>; }
