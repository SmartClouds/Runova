import type { ReactNode } from 'react';
import logo from '@/assets/app-icon-144.webp';
import lightLogo from '@/assets/app-icon-light-144.webp';
import { cn } from '@/lib/utils';

export function Logo({ className }: { className?: string }) {
  return (
    <>
      <img src={lightLogo} alt="" className={cn('dark:hidden', className)} />
      <img src={logo} alt="" className={cn('hidden dark:block', className)} />
    </>
  );
}

/** The one card of a page with nothing else on it: signing in, a new password, the setup. */
export function AuthCard({
  title,
  description,
  wide = false,
  glow = true,
  footer,
  children,
}: {
  title: string;
  description?: ReactNode;
  wide?: boolean;
  /** The green light at the top of the window. Off where the card sits inside another app's page. */
  glow?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="relative flex min-h-full flex-col items-center justify-center overflow-y-auto px-4 py-10">
      {glow ? (
        <div
          aria-hidden
          data-testid="auth-card-glow"
          className="pointer-events-none fixed inset-x-0 top-0 h-96 bg-[radial-gradient(60%_100%_at_50%_0%,hsl(var(--primary)/0.14),transparent)]"
        />
      ) : null}
      <div className={cn('relative w-full space-y-6', wide ? 'max-w-xl' : 'max-w-sm')}>
        <div className="flex flex-col items-center gap-4 text-center">
          <Logo className="size-14 rounded-2xl" />
          <div className="space-y-1.5">
            <h1 className="text-balance text-xl font-semibold tracking-tight">{title}</h1>
            {description ? (
              <p className="text-balance text-sm leading-relaxed text-muted-foreground">
                {description}
              </p>
            ) : null}
          </div>
        </div>
        <div className="glass rounded-2xl p-5 sm:p-6">{children}</div>
        {footer ? <div className="text-center text-xs text-muted-foreground">{footer}</div> : null}
      </div>
    </main>
  );
}
