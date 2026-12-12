import type { ReactNode } from 'react';

/** A part of an open card: its icon, its name and what can be done with all of it. */
export function Section({
  icon,
  title,
  action,
  children,
}: {
  icon: ReactNode;
  title: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="mb-2 flex min-h-8 items-center gap-2.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground">
        {icon}
        <h3 className="min-w-0 flex-1 font-sans font-semibold text-sm tracking-normal">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}
