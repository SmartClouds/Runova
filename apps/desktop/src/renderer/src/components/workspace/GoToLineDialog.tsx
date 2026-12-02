import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

/**
 * The line a typed answer points at, or an error to show. A number past the end lands on the
 * last line, the way VS Code treats it, so only something that is not a line at all is refused.
 */
export function parseLine(
  text: string,
  lineCount: number,
): { line: number; error?: undefined } | { line?: undefined; error: string } {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return { error: 'Type a whole number, such as 42.' };
  const line = Number(trimmed);
  if (line < 1) return { error: 'Lines start at 1.' };
  return { line: Math.min(line, Math.max(1, lineCount)) };
}

/** How many lines a text has: one more than its line breaks. */
export function countLines(text: string): number {
  let lines = 1;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lines += 1;
  return lines;
}

/** Asks for a line number in the file on screen, then hands it to `onGo`. */
export function GoToLineDialog({
  open,
  fileName,
  lineCount,
  onGo,
  onClose,
}: {
  open: boolean;
  fileName: string;
  lineCount: number;
  onGo: (line: number) => void;
  onClose: () => void;
}): React.JSX.Element {
  const [text, setText] = useState('');
  const [showError, setShowError] = useState(false);
  // Set when the dialog closes on a jump, so focus stays in the editor instead of going back.
  const jumpedRef = useRef(false);
  // The count from while it was open, so the text doesn't change as the dialog fades out.
  const countRef = useRef(lineCount);
  if (open) countRef.current = lineCount;
  const lines = countRef.current;
  const result = parseLine(text, lines);
  const error = showError && text.trim() !== '' ? result.error : undefined;

  function submit(): void {
    if (result.line === undefined) {
      setShowError(true);
      return;
    }
    jumpedRef.current = true;
    onGo(result.line);
    onClose();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        onClose();
      }}
    >
      <DialogContent
        className="flex w-[min(22rem,calc(100vw-2rem))] max-w-none flex-col gap-0 p-0"
        onOpenAutoFocus={() => {
          jumpedRef.current = false;
          setText('');
          setShowError(false);
        }}
        onCloseAutoFocus={(event) => {
          if (jumpedRef.current) event.preventDefault();
        }}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <DialogHeader className="border-b border-border/70 px-5 py-4">
            <DialogTitle className="text-base">Go to line</DialogTitle>
            <DialogDescription className="truncate">
              {fileName} has {lines.toLocaleString()} {lines === 1 ? 'line' : 'lines'}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 px-5 py-4">
            {/* The dialog puts the cursor here as it opens, being its first field. */}
            <Input
              aria-label="Line number"
              inputMode="numeric"
              placeholder={`1 to ${lines.toLocaleString()}`}
              value={text}
              aria-invalid={error ? true : undefined}
              onChange={(event) => {
                setText(event.target.value);
                setShowError(false);
              }}
            />
            {error ? (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            ) : null}
          </div>
          <DialogFooter className="flex-row items-center gap-2 border-t border-border/70 px-5 py-3 sm:justify-end">
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={text.trim() === ''}>
              Go
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
