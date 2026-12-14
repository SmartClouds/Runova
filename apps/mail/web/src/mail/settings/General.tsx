import { Page } from '@runova/mail-ui';
import { useState } from 'react';
import { Bell, ImageIcon, Undo, X } from '@/components/icons';
import { PillTabs, SectionCard } from '@/components/pageKit';
import { Switch } from '@/components/ui/switch';
import { IconAction } from '../bits';
import { setPreferences, usePreferences } from '../preferences';

const SECONDS = ['0', '5', '10', '20', '30', '60'] as const;

/** How the webmail behaves here. These stay on this computer. */
export function General() {
  const { undoSeconds, images, imagesFrom, notifications } = usePreferences();
  const [isRefused, setIsRefused] = useState(false);

  async function notify(isOn: boolean) {
    const isAllowed =
      !isOn || ('Notification' in window && (await Notification.requestPermission()) === 'granted');
    setIsRefused(!isAllowed);
    setPreferences({ notifications: isOn && isAllowed });
  }

  return (
    <Page title="General" description="These are kept in this browser.">
      <SectionCard
        headingLevel={2}
        icon={<Undo />}
        title="Time to undo"
        description="How long a letter waits after you press Send, so you can take it back."
      >
        <PillTabs
          id="undo-seconds"
          label="Time to undo"
          kind="toggle"
          items={SECONDS.map((value) => ({
            value,
            label: value === '0' ? 'None' : `${value} seconds`,
          }))}
          value={String(undoSeconds) as (typeof SECONDS)[number]}
          onChange={(value) => setPreferences({ undoSeconds: Number(value) })}
        />
      </SectionCard>
      <SectionCard
        headingLevel={2}
        icon={<ImageIcon />}
        title="Pictures from the internet"
        description="Loading them tells the sender that you read the letter, when, and from where."
      >
        <PillTabs
          id="pictures"
          label="Pictures from the internet"
          kind="toggle"
          items={[
            { value: 'ask', label: 'Ask first' },
            { value: 'always', label: 'Always load' },
          ]}
          value={images}
          onChange={(value) => setPreferences({ images: value })}
        />
        {images === 'ask' && imagesFrom.length > 0 ? (
          <div className="space-y-1.5 pt-4">
            <p className="text-xs text-muted-foreground">Always loaded from these senders:</p>
            <ul aria-label="Pictures always load from" className="flex flex-wrap gap-1.5">
              {imagesFrom.map((sender) => (
                <li
                  key={sender}
                  className="flex h-7 max-w-full items-center gap-1 rounded-full bg-foreground/[0.06] pl-3 pr-1 text-xs"
                >
                  <span className="truncate">{sender}</span>
                  <IconAction
                    label={`Ask again for ${sender}`}
                    size="icon-xs"
                    className="size-5"
                    onClick={() =>
                      setPreferences({ imagesFrom: imagesFrom.filter((one) => one !== sender) })
                    }
                  >
                    <X />
                  </IconAction>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </SectionCard>
      <SectionCard
        headingLevel={2}
        icon={<Bell />}
        title="Notifications"
        description="Tells you about new mail while this page is open and you look at something else."
        actions={
          <Switch
            aria-label="Notifications"
            checked={notifications}
            onCheckedChange={(isOn) => void notify(isOn)}
          />
        }
      >
        {isRefused ? (
          <p role="alert" className="text-xs text-destructive">
            This browser does not allow it. You can change that next to the address of this page.
          </p>
        ) : null}
      </SectionCard>
    </Page>
  );
}
