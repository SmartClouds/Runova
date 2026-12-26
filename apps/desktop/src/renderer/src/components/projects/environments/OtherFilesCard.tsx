import { OTHER_FILE_KIND_LABELS, type OtherFileKind, otherFileKind } from '@runova/core';
import type {
  AddOtherFilesResult,
  EnvOtherFileSummary,
  ProjectEnvironment,
} from '@shared/apiTypes';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  Archive,
  Download,
  File,
  FileCode,
  FileSignature,
  type IconProps,
  Key,
  Lock,
  Plus,
  RefreshCw,
  ShieldSolid,
  Trash2,
  Upload,
} from '@/components/icons';
import { Chip, SectionCard, SectionCardBody } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { formatBytes } from '@/lib/format';
import { cn } from '@/lib/utils';
import { confirmDialog } from '@/stores/confirmStore';
import { EmptySlot, IconAction, RowTile, updatedLabel } from './environmentParts';

/** Each kind's icon and tint, drawn from the theme so it reads in every theme. */
const LOOK: Record<OtherFileKind, { icon: React.ComponentType<IconProps>; tile: string }> = {
  keystore: { icon: Lock, tile: 'bg-primary/12 text-primary' },
  certificate: { icon: ShieldSolid, tile: 'bg-success/15 text-success' },
  key: { icon: Key, tile: 'bg-warning/15 text-warning' },
  profile: { icon: FileSignature, tile: 'bg-severity-low/15 text-severity-low' },
  config: { icon: FileCode, tile: 'bg-foreground/[0.08] text-foreground/80' },
  archive: { icon: Archive, tile: 'bg-foreground/[0.08] text-foreground/80' },
  file: { icon: File, tile: 'bg-foreground/[0.06] text-muted-foreground' },
};

/** True while the drag carries files, so dragging text around does not light the card. */
function carriesFiles(event: React.DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}

/**
 * The files of an environment that are not env files: a signing keystore, a certificate, a
 * service account key. They are added from a dialog or dropped on the card, and only ever come
 * back out as a copy on disk, so their contents never pass through this window.
 */
export function OtherFilesCard({
  environment,
  onChanged,
  withVault,
  run,
}: {
  environment: ProjectEnvironment;
  onChanged: () => void;
  /** Runs the action once the vault is open, asking for the passkey when it has to. */
  withVault: (action: () => void) => Promise<void>;
  /** Runs the action and shows what went wrong, or `fallback` when the error says nothing. */
  run: (action: () => Promise<void>, fallback: string) => Promise<void>;
}): React.JSX.Element {
  const files = environment.otherFiles;
  const [over, setOver] = useState(false);
  /** Enters minus leaves: moving onto a row inside fires one of each, and is not leaving. */
  const depth = useRef(0);

  function add(save: () => Promise<AddOtherFilesResult | null>): void {
    void withVault(
      () =>
        void run(async () => {
          const result = await save();
          if (!result) return;
          if (result.added > 0) {
            toast.success(result.added === 1 ? 'File saved.' : `${result.added} files saved.`);
            onChanged();
          }
          for (const error of result.errors) toast.error(error);
        }, 'Could not save those files.'),
    );
  }

  function saveCopy(file: EnvOtherFileSummary): void {
    void withVault(
      () =>
        void run(async () => {
          const copy = await window.runova.environments.saveOtherFileCopy(environment.id, file.id);
          if (!copy) return;
          toast.success(`Copied ${file.fileName} to ${copy.path}.`);
          if (copy.notIgnored) {
            toast.warning(
              `${file.fileName} is not in .gitignore, so it could be committed. Add it before your next commit.`,
            );
          }
        }, 'Could not save a copy.'),
    );
  }

  function replace(file: EnvOtherFileSummary): void {
    void withVault(
      () =>
        void run(async () => {
          const saved = await window.runova.environments.replaceOtherFile(environment.id, file.id);
          if (!saved) return;
          toast.success(`${file.fileName} replaced.`);
          onChanged();
        }, 'Could not replace that file.'),
    );
  }

  async function remove(file: EnvOtherFileSummary): Promise<void> {
    const confirmed = await confirmDialog({
      title: `Delete ${file.fileName} from ${environment.name}?`,
      description:
        "The copy saved in Runova is deleted and can't be brought back. If it is your only one, save a copy first.",
      confirmLabel: 'Delete',
      variant: 'destructive',
    });
    if (!confirmed) return;
    await run(async () => {
      await window.runova.environments.removeOtherFile(environment.id, file.id);
      onChanged();
    }, 'Could not delete the file.');
  }

  const addButton = (
    <Button
      size="sm"
      variant="soft"
      onClick={() => add(() => window.runova.environments.addOtherFiles(environment.id))}
    >
      <Plus /> Add files
    </Button>
  );

  return (
    <SectionCard
      flush
      aria-label="Other files"
      className="relative overflow-hidden"
      icon={<File />}
      title="Other files"
      extra={files.length > 0 ? <Chip>{files.length}</Chip> : undefined}
      description="Keystores, certificates, service account keys and the like. Deploys never use them, and they don't sync to your other computers."
      actions={files.length > 0 ? addButton : undefined}
      onDragEnter={(event) => {
        if (!carriesFiles(event)) return;
        depth.current += 1;
        setOver(true);
      }}
      onDragOver={(event) => {
        if (carriesFiles(event)) event.preventDefault();
      }}
      onDragLeave={(event) => {
        if (!carriesFiles(event)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setOver(false);
      }}
      onDrop={(event) => {
        depth.current = 0;
        setOver(false);
        if (!carriesFiles(event)) return;
        event.preventDefault();
        const paths = Array.from(event.dataTransfer.files)
          .map((file) => window.runova.shell.pathForFile(file))
          .filter(Boolean);
        if (paths.length > 0) {
          add(() => window.runova.environments.addOtherFilePaths(environment.id, paths));
        }
      }}
    >
      {files.length === 0 ? (
        <SectionCardBody>
          <EmptySlot
            text="Drop files here, such as upload-keystore.jks or google-services.json, up to 5 MB each. Their passwords fit under Credentials."
            action={addButton}
          />
        </SectionCardBody>
      ) : (
        <ul className="settings-rows">
          {files.map((file) => {
            const kind = otherFileKind(file.fileName);
            return (
              <li key={file.id} className="flex items-center gap-3 px-4 py-2.5">
                <RowTile icon={LOOK[kind].icon} className={LOOK[kind].tile} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-sm">{file.fileName}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {[
                      OTHER_FILE_KIND_LABELS[kind],
                      formatBytes(file.size),
                      updatedLabel(file.updatedAt),
                    ].join(' · ')}
                  </p>
                </div>
                <div className="flex shrink-0 items-center">
                  <IconAction label="Save a copy" onClick={() => saveCopy(file)}>
                    <Download />
                  </IconAction>
                  <IconAction label="Replace with a newer file" onClick={() => replace(file)}>
                    <RefreshCw />
                  </IconAction>
                  <IconAction label="Delete" onClick={() => void remove(file)}>
                    <Trash2 />
                  </IconAction>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {over && (
        <div
          aria-hidden
          className={cn(
            'glass pointer-events-none absolute inset-0 z-20 flex items-center justify-center gap-2 rounded-[inherit] text-sm font-medium',
            'outline-2 -outline-offset-2 outline-dashed outline-primary/60',
          )}
        >
          <Upload className="h-4 w-4 text-primary" /> Drop to add
        </div>
      )}
    </SectionCard>
  );
}
