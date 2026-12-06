import { CircleCheck, KeyRound, Link2, ShieldOff, UserCheck, UserX } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiRequest, type Problem } from '@/lib/admin/api';
import { errorsFor, type FieldErrors, unplacedErrors } from '@/lib/admin/problems';
import {
  isStaffUser,
  KIND_LABELS,
  type Role,
  roleOf,
  type SetupLink,
  STATUS_LABELS,
  type StaffUser,
  userStatus,
} from '@/lib/admin/users';
import { ConfirmButton } from './ConfirmButton';
import { EmailVerificationPanel } from './EmailVerificationPanel';
import { ErrorSummary } from './ErrorSummary';
import { Field } from './Field';
import { RoleField } from './RoleField';
import { SetupLinkPanel } from './SetupLinkPanel';
import { UserPlanPanel } from './UserPlanPanel';
import { formatTime } from './useAdminList';

const FIELDS = ['displayName', 'roles'];

type LinkKind = 'Invitation link' | 'Password reset link';

const ifMatch = (user: StaffUser) => `"${user.version}"`;

/**
 * One user: their name, their role when they are staff, and the Admin actions on them. A Runova
 * account has no role to pick, so saving it never makes it staff.
 */
export default function UserEditor({ id }: { id: number }) {
  const [user, setUser] = useState<StaffUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<Role>('Editor');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [link, setLink] = useState<{ kind: LinkKind; link: SetupLink } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const summary = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (problem) summary.current?.focus();
  }, [problem]);

  const show = useCallback((next: StaffUser) => {
    setUser(next);
    setDisplayName(next.displayName);
    const kind = roleOf(next);
    if (kind !== 'Account') setRole(kind);
  }, []);

  const fail = (next: Problem) => {
    setProblem(next);
    setErrors(next.errors);
    setMessage(null);
    setNotice(null);
  };

  const load = useCallback(async () => {
    const response = await apiRequest<StaffUser>(`/users/${id}`);
    setLoading(false);
    if (response.ok) show(response.value);
    else setProblem(response.problem);
  }, [id, show]);

  useEffect(() => {
    void load();
  }, [load]);

  /** One call at a time, against the version on screen; a success shows the account as it is now. */
  const once = async (action: (current: StaffUser) => Promise<void>) => {
    if (busy.current || !user) return;
    busy.current = true;
    try {
      await action(user);
    } finally {
      busy.current = false;
    }
  };

  const patch = (body: Record<string, unknown>, done: string) =>
    once(async (current) => {
      const response = await apiRequest<StaffUser>(`/users/${current.id}`, {
        method: 'PATCH',
        body,
        ifMatch: ifMatch(current),
      });
      if (!response.ok) return fail(response.problem);
      show(response.value);
      setProblem(null);
      setErrors({});
      setMessage(done);
    });

  const resetTwoFactor = () =>
    once(async (current) => {
      const response = await apiRequest(`/users/${current.id}/two-factor`, { method: 'DELETE' });
      if (!response.ok) return fail(response.problem);
      setProblem(null);
      setMessage(null);
      await load();
    });

  const makeLink = (kind: LinkKind) =>
    once(async (current) => {
      const path = kind === 'Invitation link' ? 'invitations' : 'password-resets';
      const response = await apiRequest<SetupLink>(`/users/${current.id}/${path}`, {
        method: 'POST',
      });
      if (!response.ok) return fail(response.problem);
      setProblem(null);
      setLink({ kind, link: response.value });
    });

  const verifyEmail = () =>
    once(async (current) => {
      const response = await apiRequest<StaffUser>(`/users/${current.id}/email-verifications`, {
        method: 'POST',
      });
      if (!response.ok) return fail(response.problem);
      show(response.value);
      setProblem(null);
      setErrors({});
      setNotice(`The email is verified. ${response.value.displayName} can sign in now.`);
    });

  const resendVerification = () =>
    once(async (current) => {
      setSending(true);
      try {
        const response = await apiRequest(`/users/${current.id}/verification-emails`, {
          method: 'POST',
        });
        if (!response.ok) return fail(response.problem);
        setProblem(null);
        setNotice(
          `A new verification email is on its way to ${current.email}. The link in the earlier one no longer works.`,
        );
      } finally {
        setSending(false);
      }
    });

  const status = user ? userStatus(user) : null;
  const staff = user ? isStaffUser(user) : false;

  return (
    <div className="grid max-w-2xl gap-6">
      <div className="grid gap-2">
        <a
          href="/admin/users"
          className="text-muted-foreground text-sm transition-colors duration-[120ms] hover:text-foreground"
        >
          All users
        </a>
        <h1 className="font-display font-extrabold text-3xl tracking-tight">
          {user?.displayName ?? 'User'}
        </h1>
        {user && <p className="text-muted-foreground">{user.email}</p>}
      </div>
      <ErrorSummary
        problem={problem}
        unplaced={unplacedErrors(errors, FIELDS)}
        summaryRef={summary}
      />
      {loading && <p className="text-muted-foreground">Loading.</p>}
      {user && status && (
        <>
          {notice && (
            <p
              role="status"
              className="flex items-start gap-2.5 rounded-inner border border-success/30 bg-success/8 p-3 text-sm"
            >
              <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
              {notice}
            </p>
          )}
          {!staff && !user.emailConfirmed && (
            <EmailVerificationPanel
              user={user}
              sending={sending}
              onVerify={() => void verifyEmail()}
              onResend={() => void resendVerification()}
            />
          )}
          <form
            noValidate
            className="grid gap-6"
            onSubmit={(event) => {
              event.preventDefault();
              void patch(
                staff
                  ? { displayName: displayName.trim(), roles: [role] }
                  : { displayName: displayName.trim() },
                'Saved.',
              );
            }}
          >
            <Field id="user-name" label="Name" errors={errorsFor(errors, 'displayName')}>
              {(control) => (
                <Input
                  {...control}
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                />
              )}
            </Field>
            {staff && (
              <RoleField
                id="user-role"
                value={role}
                onChange={setRole}
                errors={errorsFor(errors, 'roles')}
              />
            )}
            <div className="flex flex-wrap items-center gap-4 border-t pt-6">
              <Button type="submit">Save</Button>
              {message && (
                <p role="status" className="text-sm">
                  {message}
                </p>
              )}
            </div>
          </form>
          <section className="grid gap-4 border-t pt-6" aria-labelledby="user-account">
            <h2 id="user-account" className="font-display font-bold text-xl">
              Account
            </h2>
            <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
              <dt className="font-medium">Type</dt>
              <dd>{KIND_LABELS[roleOf(user)]}</dd>
              <dt className="font-medium">Joined</dt>
              <dd>{formatTime(user.createdAt)}</dd>
              <dt className="font-medium">Status</dt>
              <dd>{STATUS_LABELS[status]}</dd>
              <dt className="font-medium">Last sign-in</dt>
              <dd>{formatTime(user.lastSignInAt)}</dd>
              <dt className="font-medium">Two-factor</dt>
              <dd>
                {user.twoFactorEnabled ? 'Two-factor sign-in is on.' : 'Two-factor sign-in is off.'}
              </dd>
            </dl>
            <div className="flex flex-wrap gap-4">
              {user.disabled ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void patch({ disabled: false }, 'The account is enabled.')}
                >
                  <UserCheck aria-hidden />
                  Enable account
                </Button>
              ) : (
                <ConfirmButton
                  danger
                  icon={<UserX aria-hidden />}
                  label="Disable account"
                  title={`Disable ${user.displayName}?`}
                  description="They are signed out everywhere at once and can not sign in until an Admin enables the account again."
                  confirmLabel="Disable"
                  onConfirm={() => void patch({ disabled: true }, 'The account is disabled.')}
                />
              )}
              {user.twoFactorEnabled && (
                <ConfirmButton
                  danger
                  icon={<ShieldOff aria-hidden />}
                  label="Reset two-factor"
                  title={`Reset two-factor for ${user.displayName}?`}
                  description="Their authenticator and recovery codes stop working. They sign in with the password alone until they turn two-factor on again."
                  confirmLabel="Reset"
                  onConfirm={() => void resetTwoFactor()}
                />
              )}
              {status === 'invited' ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void makeLink('Invitation link')}
                >
                  <Link2 aria-hidden />
                  New invitation link
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void makeLink('Password reset link')}
                >
                  <KeyRound aria-hidden />
                  Password reset link
                </Button>
              )}
            </div>
            {link && <SetupLinkPanel id="user-link" label={link.kind} link={link.link} />}
          </section>
          <UserPlanPanel userId={user.id} />
        </>
      )}
    </div>
  );
}
