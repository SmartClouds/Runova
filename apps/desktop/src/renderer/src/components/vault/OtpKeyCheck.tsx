import { groupOtpCode, otpCode, otpErrorText, readOtp } from '@runova/core';
import { useEffect, useMemo, useState } from 'react';
import { Check, TriangleAlert } from '@/components/icons';

/**
 * Under the authenticator key in the entry editor: what is wrong with it in plain words, or what
 * it gives and the code it makes now, so a mistyped key is caught before it is saved (E181).
 */
export function OtpKeyCheck({ value }: { value: string }): React.JSX.Element | null {
  const read = useMemo(() => (value.trim() ? readOtp(value) : null), [value]);
  const [code, setCode] = useState<string | null>(null);

  useEffect(() => {
    setCode(null);
    if (!read?.ok) return;
    let live = true;
    void otpCode(read.otp, Date.now()).then(
      (shown) => {
        if (live) setCode(shown.code);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [read]);

  if (!read) return null;
  if (!read.ok) {
    return (
      <p
        role="status"
        aria-label="Key check"
        className="flex items-center gap-1.5 text-xs text-destructive"
      >
        <TriangleAlert className="h-3 w-3 shrink-0" />
        {otpErrorText(read.error)}
      </p>
    );
  }
  const { otp } = read;
  const what =
    otp.type === 'totp'
      ? `${otp.digits}-digit codes every ${otp.period} seconds`
      : `${otp.digits}-digit codes, one per press`;
  return (
    <p
      role="status"
      aria-label="Key check"
      className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground"
    >
      <Check className="h-3 w-3 shrink-0 text-primary" />
      <span>{otp.issuer ? `${otp.issuer}, ${what}` : what}</span>
      {code && (
        <span>
          · now <span className="font-mono font-medium text-foreground">{groupOtpCode(code)}</span>
        </span>
      )}
    </p>
  );
}
