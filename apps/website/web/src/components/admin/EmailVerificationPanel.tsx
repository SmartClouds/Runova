import { MailCheck, MailWarning, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { StaffUser } from '@/lib/admin/users';
import { ConfirmButton } from './ConfirmButton';

interface EmailVerificationPanelProps {
  user: StaffUser;
  /** True while the new verification email is being asked for. */
  sending: boolean;
  onVerify: () => void;
  onResend: () => void;
}

/**
 * For a Runova account that never opened its verification email: says what that costs them, and
 * lets an Admin vouch for the address or send a fresh link. Staff never see it, since they
 * confirm their email from their invitation.
 */
export function EmailVerificationPanel({
  user,
  sending,
  onVerify,
  onResend,
}: EmailVerificationPanelProps) {
  return (
    <section
      aria-labelledby="user-verification"
      className="grid gap-4 rounded-box border border-warning/30 bg-warning/8 p-5"
    >
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-warning/14 text-warning">
          <MailWarning aria-hidden className="size-5" />
        </span>
        <div className="grid gap-1">
          <h2 id="user-verification" className="font-semibold text-lg">
            Email not verified
          </h2>
          <p className="text-sm">
            {user.displayName} has not opened the link we sent to{' '}
            <span className="font-medium">{user.email}</span>. Until the email is verified they can
            not sign in, and the account is deleted a week after they signed up.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 sm:pl-12">
        <ConfirmButton
          primary
          icon={<MailCheck aria-hidden />}
          label="Verify email"
          title={`Verify ${user.email}?`}
          description={`Only do this when you know the address belongs to ${user.displayName}, for example because they wrote to you from it. They can sign in right away, and the link in their email stops working.`}
          confirmLabel="Verify email"
          onConfirm={onVerify}
        />
        {user.disabled ? (
          <p className="text-muted-foreground text-sm">
            Enable the account to send it a verification email.
          </p>
        ) : (
          <Button type="button" variant="outline" disabled={sending} onClick={onResend}>
            <Send aria-hidden />
            {sending ? 'Sending…' : 'Resend verification email'}
          </Button>
        )}
      </div>
    </section>
  );
}
