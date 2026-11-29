import { TriangleAlert } from '@/components/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * What the server's SSH check asks for when it cannot see an SSH connection that stays: its
 * phrase and the password again (a step-up). Used where a tunnel change goes over the core domain.
 */
export function GuardPhrase({
  id,
  message,
  confirmationPhrase,
  phrase,
  password,
  onPhrase,
  onPassword,
}: {
  id: string;
  message: string;
  confirmationPhrase: string | null | undefined;
  phrase: string;
  password: string;
  onPhrase: (value: string) => void;
  onPassword: (value: string) => void;
}): React.JSX.Element {
  return (
    <div className="space-y-2 rounded-xl bg-destructive/[0.05] px-3 py-2.5 ring-1 ring-inset ring-destructive/20">
      <p className="flex items-start gap-2 text-xs text-destructive">
        <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
        {message}
      </p>
      <Label htmlFor={`${id}-phrase`} className="text-xs text-muted-foreground">
        Type <span className="font-mono text-foreground">{confirmationPhrase}</span>
      </Label>
      <Input
        id={`${id}-phrase`}
        value={phrase}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => onPhrase(event.target.value)}
        className="h-8 font-mono text-xs"
      />
      <Label htmlFor={`${id}-password`} className="text-xs text-muted-foreground">
        Your password on the server core
      </Label>
      <Input
        id={`${id}-password`}
        type="password"
        value={password}
        autoComplete="current-password"
        onChange={(event) => onPassword(event.target.value)}
        className="h-8 text-xs"
      />
    </div>
  );
}
