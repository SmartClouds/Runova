import type { ChatSessionSpec } from '../../shared/apiTypes';
import { locateTranscript } from './chatTranscript';
import { liveTranscriptCandidates, localHistoryFs } from './sessionHistory';
import { agentStatus } from './statusTracker';

/** The transcript a running CLI writes, for the chat view here and the one on a phone. */
export function locateLiveTranscript(
  spec: ChatSessionSpec,
  claimed: ReadonlySet<string>,
): Promise<string | null> {
  return locateTranscript(
    {
      claudeTranscriptPath: (id) => agentStatus.transcriptPath(id),
      candidates: (cliId, cwd) => liveTranscriptCandidates(localHistoryFs, cliId, cwd),
    },
    spec,
    claimed,
  );
}
