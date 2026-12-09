/** A key's SHA256 fingerprint inside a change's line. */
const FINGERPRINT = /(SHA256:[A-Za-z0-9+/]+)/;

/**
 * A change's readable line as plain text, with any key fingerprint set in mono so it reads as
 * one token and breaks anywhere instead of pushing the line around.
 */
export function SummaryText({ text }: { text: string }): React.JSX.Element {
  const parts = text.split(FINGERPRINT);
  return (
    <>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <span key={index} className="break-all font-mono text-[0.92em]">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}
