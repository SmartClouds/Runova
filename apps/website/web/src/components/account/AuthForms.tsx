import { ArrowRight, Fingerprint, MailCheck } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Field } from '@/components/admin/Field';
import { Button } from '@/components/ui/button';
import { apiRequest, goesToAdmin, type Problem, safeAccountPath } from '@/lib/account/api';
import { passkeysSupported, runPasskey } from '@/lib/account/passkeys';
import { type SignInOptions, useSignInOptions } from '@/lib/account/signInOptions';
import { unplacedErrors } from '@/lib/admin/problems';
import { captchaField, useCaptcha } from './Captcha';
import { AppInput, PasswordInput } from './fields';
import { knownProviders, PROVIDERS, providerError, providerStart } from './providers';
import { Notice } from './ui';

const goTo = (path: string) => window.location.assign(path);

/**
 * The ways in that need no password: a passkey when the browser has passkeys (E115), and
 * "Continue with Google", "Apple" or "Microsoft" for each one the API says is set up (E116).
 */
function OtherWays({
  next,
  options,
  passkeys,
  passkeyBusy,
  onPasskey,
}: {
  next: string;
  options: SignInOptions | null;
  passkeys: boolean;
  passkeyBusy: boolean;
  onPasskey: () => void;
}) {
  const providers = knownProviders(options?.providers);
  if (providers.length === 0 && !passkeys) return null;
  return (
    <>
      {passkeys && (
        <Button
          type="button"
          variant="outline"
          className="w-full app-field border-0"
          onClick={onPasskey}
          disabled={passkeyBusy}
        >
          <Fingerprint />
          {passkeyBusy ? 'Waiting for your passkey…' : 'Use a passkey'}
        </Button>
      )}
      {providers.map((name) => {
        const { label, Mark } = PROVIDERS[name];
        return (
          <Button key={name} asChild variant="outline" className="w-full app-field border-0">
            <a href={providerStart(name, next)}>
              <Mark />
              Continue with {label}
            </a>
          </Button>
        );
      })}
      <div className="flex items-center gap-3 text-muted-foreground text-xs">
        <span className="h-px flex-1 bg-foreground/10" />
        or with your email
        <span className="h-px flex-1 bg-foreground/10" />
      </div>
    </>
  );
}

function Title({ children, lead }: { children: ReactNode; lead?: ReactNode }) {
  return (
    <div className="mb-6">
      <h1 className="font-display font-bold text-2xl tracking-tight">{children}</h1>
      {lead && <p className="mt-1.5 text-muted-foreground text-sm leading-relaxed">{lead}</p>}
    </div>
  );
}

/** A lock's message with how long is left, rounded up to whole minutes. */
function lockedProblem(problem: Problem): Problem {
  if (problem.type !== 'account-locked' || !problem.retryAfter) return problem;
  const minutes = Math.max(1, Math.ceil(problem.retryAfter / 60));
  const wait = `Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
  return { ...problem, detail: `${problem.detail || problem.title} ${wait}` };
}

const messageProblem = (message: string): Problem => ({
  type: 'passkey',
  title: message,
  status: 0,
  detail: message,
  errors: {},
});

export function SignIn({ navigate = goTo }: { navigate?: (path: string) => void }) {
  const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
  const next = safeAccountPath(params.get('next') ?? params.get('returnUrl'));
  const providerTwoFactor = params.get('step') === 'two-factor';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [step, setStep] = useState<'password' | 'code'>(providerTwoFactor ? 'code' : 'password');
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [unverified, setUnverified] = useState(false);
  const [resent, setResent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [passkeys] = useState(passkeysSupported);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const providerProblem = providerError(params.get('error'));
  const options = useSignInOptions();
  // The code step after a provider needs no check: the provider already let the person in.
  const captcha = useCaptcha(providerTwoFactor ? null : (options?.captcha ?? null), 'sign-in');
  const resendCaptcha = useCaptcha(
    unverified && !resent ? (options?.captcha ?? null) : null,
    'verification-email',
  );

  const submit = async (event: { preventDefault(): void }) => {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    const cleaned = useRecovery ? code.trim() : code.replace(/\s/g, '');
    const response = providerTwoFactor
      ? await apiRequest('/two-factor-sign-ins', {
          method: 'POST',
          body: { code: useRecovery ? null : cleaned, recoveryCode: useRecovery ? cleaned : null },
        })
      : await apiRequest('/sessions', {
          method: 'POST',
          body: {
            email,
            password,
            twoFactorCode: step === 'code' && !useRecovery ? cleaned : null,
            recoveryCode: step === 'code' && useRecovery ? cleaned : null,
            ...captchaField(captcha),
          },
        });
    setBusy(false);
    if (response.ok) {
      navigate(next);
      return;
    }
    captcha.reset();
    const failure = response.problem;
    if (failure.errors.captchaToken) {
      captcha.showErrors(failure.errors.captchaToken);
      return;
    }
    if (failure.type === 'two-factor-required' && step === 'password') {
      setStep('code');
      return;
    }
    if (failure.type === 'email-unverified') setUnverified(true);
    setProblem(lockedProblem(failure));
  };

  // No email, password or code: the passkey says who it is, and its fingerprint, face or PIN is the second factor.
  const signInWithPasskey = async () => {
    setPasskeyBusy(true);
    setProblem(null);
    setUnverified(false);
    const ceremony = await runPasskey('sign-in');
    if (!ceremony.ok) {
      setPasskeyBusy(false);
      if (!ceremony.cancelled) setProblem(messageProblem(ceremony.message));
      return;
    }
    const response = await apiRequest('/passkey-sign-ins', {
      method: 'POST',
      body: { challengeId: ceremony.challengeId, credential: ceremony.credential },
    });
    setPasskeyBusy(false);
    if (response.ok) {
      navigate(next);
      return;
    }
    setProblem(response.problem);
  };

  const resend = async () => {
    const response = await apiRequest('/verification-emails', {
      method: 'POST',
      body: { email, ...captchaField(resendCaptcha) },
    });
    resendCaptcha.reset();
    if (!response.ok && response.problem.errors.captchaToken) {
      resendCaptcha.showErrors(response.problem.errors.captchaToken);
      return;
    }
    setResent(true);
  };

  return (
    <>
      <Title
        lead={
          step === 'code'
            ? 'Open your authenticator app and enter the 6-digit code for Runova.'
            : goesToAdmin(next)
              ? 'Sign in with your staff account to open the admin panel.'
              : 'Welcome back. Sign in to sync this computer and manage your devices.'
        }
      >
        {step === 'code' ? 'Two-step check' : 'Sign in to Runova'}
      </Title>
      <div className="grid gap-4">
        {providerProblem && <Notice tone="warning">{providerProblem}</Notice>}
        {problem && !unverified && <Notice tone="danger">{problem.detail || problem.title}</Notice>}
        {unverified && (
          <Notice tone="warning" title="Confirm your email first">
            {resent ? (
              <p>A new link is on its way to {email}. Open it to finish.</p>
            ) : (
              <div className="grid gap-3">
                <p>
                  Open the link we sent to {email}.{' '}
                  <button
                    type="button"
                    className="link disabled:opacity-60"
                    onClick={resend}
                    disabled={resendCaptcha.required && !resendCaptcha.token}
                  >
                    Send a new link
                  </button>
                </p>
                {resendCaptcha.widget}
              </div>
            )}
          </Notice>
        )}
        {step === 'password' && (
          <OtherWays
            next={next}
            options={options}
            passkeys={passkeys}
            passkeyBusy={passkeyBusy}
            onPasskey={signInWithPasskey}
          />
        )}
        <form onSubmit={submit} className="grid gap-4">
          {step === 'password' ? (
            <>
              <Field id="email" label="Email">
                {(control) => (
                  <AppInput
                    {...control}
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    autoFocus
                  />
                )}
              </Field>
              <Field
                id="password"
                label={
                  <span className="flex w-full justify-between">
                    Password
                    <a href="/account/forgot-password" className="link-muted font-normal text-xs">
                      Forgot it?
                    </a>
                  </span>
                }
              >
                {(control) => (
                  <PasswordInput
                    {...control}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                )}
              </Field>
            </>
          ) : (
            <Field id="code" label={useRecovery ? 'Recovery code' : 'Code'}>
              {(control) => (
                <AppInput
                  {...control}
                  inputMode={useRecovery ? 'text' : 'numeric'}
                  autoComplete="one-time-code"
                  className="font-mono tracking-[0.2em]"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  required
                  autoFocus
                />
              )}
            </Field>
          )}
          {captcha.widget}
          <Button
            type="submit"
            disabled={busy || (captcha.required && !captcha.token)}
            className="w-full"
          >
            {busy ? 'Signing in…' : 'Sign in'}
            {!busy && <ArrowRight />}
          </Button>
          {step === 'code' && (
            <button
              type="button"
              className="link-muted text-sm"
              onClick={() => setUseRecovery((v) => !v)}
            >
              {useRecovery ? 'Use the authenticator code' : 'Use a recovery code instead'}
            </button>
          )}
        </form>
        {step === 'password' && (
          <p className="text-center text-muted-foreground text-sm">
            New to Runova?{' '}
            <a
              className="link"
              href={`/account/register${next !== '/account' ? `?next=${encodeURIComponent(next)}` : ''}`}
            >
              Make an account
            </a>
          </p>
        )}
      </div>
    </>
  );
}

/** A rough guide to how hard a password is to guess, shown while typing. Never blocks. */
function strength(password: string): { score: number; label: string } {
  if (!password) return { score: 0, label: '' };
  let pool = 0;
  if (/[a-z]/.test(password)) pool += 26;
  if (/[A-Z]/.test(password)) pool += 26;
  if (/\d/.test(password)) pool += 10;
  if (/[^A-Za-z0-9]/.test(password)) pool += 33;
  const bits =
    password.length * Math.log2(Math.max(pool, 1)) * (new Set(password).size / password.length);
  const score = bits < 36 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4;
  return { score, label: ['', 'Weak', 'Fair', 'Strong', 'Very strong'][score] as string };
}

export function StrengthMeter({ password }: { password: string }) {
  const { score, label } = strength(password);
  return (
    <div className="flex items-center gap-2" aria-live="polite">
      <div className="flex flex-1 gap-1">
        {[1, 2, 3, 4].map((step) => (
          <span
            key={step}
            className={`h-1 flex-1 rounded-full transition-colors duration-200 ${step <= score ? (score <= 1 ? 'bg-destructive' : score === 2 ? 'bg-warning' : 'bg-primary') : 'bg-foreground/10'}`}
          />
        ))}
      </div>
      <span className="w-20 text-right text-muted-foreground text-xs">{label}</span>
    </div>
  );
}

const REGISTER_FIELDS = ['displayName', 'email', 'password'];

/**
 * The problem for the notice above a form, or null when every message sits under a field. A
 * refusal no field shows (the antiforgery token, a captcha error with no widget on the page) still
 * needs words, or the button comes back and nothing tells the person why.
 */
function withoutFieldErrors(problem: Problem, fields: string[], captcha: boolean): Problem | null {
  const shown = captcha ? [...fields, 'captchaToken'] : fields;
  const placed = Object.keys(problem.errors).length > 0;
  return placed && unplacedErrors(problem.errors, shown).length === 0 ? null : problem;
}

export function Register() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const options = useSignInOptions();
  const captcha = useCaptcha(sentTo ? null : (options?.captcha ?? null), 'register');
  const resendCaptcha = useCaptcha(
    sentTo ? (options?.captcha ?? null) : null,
    'verification-email',
  );

  const submit = async (event: { preventDefault(): void }) => {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    const response = await apiRequest('/accounts', {
      method: 'POST',
      body: { email, password, displayName: name, ...captchaField(captcha) },
    });
    setBusy(false);
    if (response.ok) {
      setSentTo(email);
      return;
    }
    captcha.reset();
    captcha.showErrors(response.problem.errors.captchaToken ?? []);
    setErrors(response.problem.errors);
    setProblem(withoutFieldErrors(response.problem, REGISTER_FIELDS, captcha.required));
  };

  const sendAgain = async (to: string) => {
    const response = await apiRequest('/verification-emails', {
      method: 'POST',
      body: { email: to, ...captchaField(resendCaptcha) },
    });
    resendCaptcha.reset();
    resendCaptcha.showErrors(response.ok ? [] : (response.problem.errors.captchaToken ?? []));
  };

  if (sentTo) {
    return (
      <div className="grid justify-items-center gap-4 text-center">
        <div className="flex size-14 items-center justify-center rounded-full bg-primary/12 text-primary">
          <MailCheck className="size-6" aria-hidden />
        </div>
        <Title
          lead={`We sent a link to ${sentTo}. Open it on any device to confirm your email and finish.`}
        >
          Check your email
        </Title>
        <p className="text-muted-foreground text-sm">
          Nothing there after a few minutes? Look in spam, or{' '}
          <button
            type="button"
            className="link disabled:opacity-60"
            onClick={() => sendAgain(sentTo)}
            disabled={resendCaptcha.required && !resendCaptcha.token}
          >
            send it again
          </button>
          .
        </p>
        {resendCaptcha.widget && <div className="w-full">{resendCaptcha.widget}</div>}
      </div>
    );
  }

  return (
    <>
      <Title lead="Sign in on every computer and your projects, servers and settings come with you.">
        Make your Runova account
      </Title>
      <div className="grid gap-4">
        <OtherWays
          next="/account"
          options={options}
          passkeys={false}
          passkeyBusy={false}
          onPasskey={() => {}}
        />
        {problem && <Notice tone="danger">{problem.detail || problem.title}</Notice>}
        <form onSubmit={submit} className="grid gap-4">
          <Field id="name" label="Your name" errors={errors.displayName}>
            {(control) => (
              <AppInput
                {...control}
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                maxLength={100}
                autoFocus
              />
            )}
          </Field>
          <Field id="email" label="Email" errors={errors.email}>
            {(control) => (
              <AppInput
                {...control}
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            )}
          </Field>
          <Field
            id="password"
            label="Password"
            hint="12 characters or more. A few unrelated words make a strong one."
            errors={errors.password}
          >
            {(control) => (
              <div className="grid gap-2">
                <PasswordInput
                  {...control}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={12}
                />
                <StrengthMeter password={password} />
              </div>
            )}
          </Field>
          {captcha.widget}
          <Button
            type="submit"
            disabled={busy || (captcha.required && !captcha.token)}
            className="w-full"
          >
            {busy ? 'Making your account…' : 'Make account'}
          </Button>
        </form>
        <p className="text-center text-muted-foreground text-sm">
          Have an account already?{' '}
          <a className="link" href="/account/sign-in">
            Sign in
          </a>
        </p>
      </div>
    </>
  );
}

function tokenFromHash(): string {
  return new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';
}

export function VerifyEmail({ navigate = goTo }: { navigate?: (path: string) => void }) {
  const [state, setState] = useState<'working' | 'signed-in' | 'confirmed' | 'failed'>('working');
  const [problem, setProblem] = useState<Problem | null>(null);
  useEffect(() => {
    const token = tokenFromHash();
    // The token leaves the address bar at once, so it is not left in history.
    window.history.replaceState(null, '', window.location.pathname);
    void apiRequest<{ signedIn: boolean }>('/email-verifications', {
      method: 'POST',
      body: { token },
    }).then((r) => {
      if (r.ok) {
        setState(r.value.signedIn ? 'signed-in' : 'confirmed');
        if (r.value.signedIn) setTimeout(() => navigate('/account'), 1200);
      } else {
        setProblem(r.problem);
        setState('failed');
      }
    });
  }, [navigate]);
  if (state === 'working') return <Title lead="One moment.">Confirming your email</Title>;
  if (state === 'failed') {
    return (
      <>
        <Title>That link did not work</Title>
        <Notice tone="danger">
          {problem?.detail || 'The link may have been used already, or it expired.'}
        </Notice>
        <p className="mt-4 text-muted-foreground text-sm">
          Sign in to ask for a new one:{' '}
          <a className="link" href="/account/sign-in">
            Sign in
          </a>
        </p>
      </>
    );
  }
  return (
    <>
      <Title
        lead={
          state === 'signed-in'
            ? 'You are signed in. Taking you to your account.'
            : 'Sign in to finish.'
        }
      >
        Email confirmed
      </Title>
      <Notice tone="success">Your account is ready to use on every computer.</Notice>
      {state === 'confirmed' && (
        <Button asChild className="mt-4 w-full">
          <a href="/account/sign-in">Sign in</a>
        </Button>
      )}
    </>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string[] | undefined>();
  const options = useSignInOptions();
  const captcha = useCaptcha(options?.captcha ?? null, 'password-reset');
  const submit = async (event: { preventDefault(): void }) => {
    event.preventDefault();
    const response = await apiRequest('/password-resets', {
      method: 'POST',
      body: { email, ...captchaField(captcha) },
    });
    if (response.ok) {
      setSent(true);
      return;
    }
    captcha.reset();
    const { errors, detail } = response.problem;
    captcha.showErrors(errors.captchaToken ?? []);
    setError(errors.captchaToken ? undefined : (errors.email ?? [detail]));
  };
  if (sent) {
    return (
      <>
        <Title
          lead={`If ${email} has a Runova account, a link to pick a new password is on its way. It works for one hour.`}
        >
          Check your email
        </Title>
        <a className="link text-sm" href="/account/sign-in">
          Back to sign in
        </a>
      </>
    );
  }
  return (
    <>
      <Title lead="Enter the email of your account and we will send a link to pick a new password.">
        Forgot your password?
      </Title>
      <form onSubmit={submit} className="grid gap-4">
        <Field id="email" label="Email" errors={error}>
          {(control) => (
            <AppInput
              {...control}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoFocus
            />
          )}
        </Field>
        {captcha.widget}
        <Button type="submit" disabled={captcha.required && !captcha.token} className="w-full">
          Send the link
        </Button>
        <a className="link-muted text-center text-sm" href="/account/sign-in">
          Back to sign in
        </a>
      </form>
    </>
  );
}

export function ResetPassword() {
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  useEffect(() => {
    setToken(tokenFromHash());
    window.history.replaceState(null, '', window.location.pathname);
  }, []);
  const submit = async (event: { preventDefault(): void }) => {
    event.preventDefault();
    const response = await apiRequest('/password-setups', {
      method: 'POST',
      body: { token, password },
    });
    if (response.ok) setDone(true);
    else {
      setErrors(response.problem.errors);
      setProblem(withoutFieldErrors(response.problem, ['password'], false));
    }
  };
  if (done) {
    return (
      <>
        <Title lead="Every other browser and computer was signed out. Sign in again with the new password.">
          Password changed
        </Title>
        <Button asChild className="w-full">
          <a href="/account/sign-in">Sign in</a>
        </Button>
      </>
    );
  }
  return (
    <>
      <Title lead="Pick a new password for your Runova account.">Choose a new password</Title>
      {problem && (
        <Notice tone="danger" className="mb-4">
          {problem.detail || problem.title}
        </Notice>
      )}
      <form onSubmit={submit} className="grid gap-4">
        <Field
          id="password"
          label="New password"
          hint="12 characters or more."
          errors={errors.password}
        >
          {(control) => (
            <div className="grid gap-2">
              <PasswordInput
                {...control}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={12}
                autoFocus
              />
              <StrengthMeter password={password} />
            </div>
          )}
        </Field>
        <Button type="submit" className="w-full">
          Save the new password
        </Button>
      </form>
    </>
  );
}
