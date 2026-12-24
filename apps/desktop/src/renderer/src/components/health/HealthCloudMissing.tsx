import { Notice } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { useHealthActions, useHealthCloudMissing } from './useHealth';

const LIST = new Intl.ListFormat('en', { type: 'conjunction' });

/**
 * Says when Runova Cloud still checks monitors this computer has lost, which would otherwise go on
 * alerting with nothing on the page, and brings them back.
 */
export function HealthCloudMissing({
  projectId,
}: {
  projectId?: string;
}): React.JSX.Element | null {
  const missing = useHealthCloudMissing(projectId);
  const { cloudRestore } = useHealthActions();
  if (missing.length === 0) return null;

  const ready = missing.filter((one) => one.projectId !== null);
  const homeless = missing.filter((one) => one.projectId === null);
  const names = LIST.format(ready.map((one) => one.name));
  return (
    <Notice
      role="status"
      aria-label="Monitors missing here"
      tone="warning"
      action={
        ready.length > 0 && (
          <Button
            size="sm"
            disabled={cloudRestore.isPending}
            onClick={() => cloudRestore.mutate(ready.map((one) => one.monitorId))}
          >
            {ready.length === 1 ? 'Bring it back' : 'Bring them back'}
          </Button>
        )
      }
    >
      {ready.length > 0 && (
        <p>
          {ready.length === 1
            ? `Runova Cloud still checks a monitor that is missing from this computer: ${names}.`
            : `Runova Cloud still checks ${ready.length} monitors that are missing from this computer: ${names}.`}
        </p>
      )}
      {homeless.map((one) => (
        <p key={one.monitorId}>
          {one.name} belongs to {one.projectName}, which is not on this computer. Add that project
          first.
        </p>
      ))}
    </Notice>
  );
}
