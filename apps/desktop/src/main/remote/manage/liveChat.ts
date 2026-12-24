import { createChatFollower } from '../../agents/chatTranscript';
import { locateLiveTranscript } from '../../agents/liveTranscript';
import { agentStatus } from '../../agents/statusTracker';
import { terminalUsage } from '../../ipc/terminal';
import type { ManageChatDeps } from './chatMethods';

export const liveChat: ManageChatDeps = {
  session: async (sessionId) => {
    const { sessions } = await terminalUsage();
    const session = sessions.find((one) => one.sessionId === sessionId);
    if (!session) return null;
    const tab = agentStatus.conversationTab(sessionId);
    return {
      sessionId,
      cliId: tab?.cliId ?? session.cliId ?? '',
      cwd: tab?.cwd ?? '',
      startedAt: session.createdAt,
      ...(tab?.conversationId ? { conversationId: tab.conversationId } : {}),
    };
  },
  // One each, so a phone and the desktop's own chat view can read the same conversation.
  follow: (spec, onAppend) => {
    const follower = createChatFollower({ locate: locateLiveTranscript, send: onAppend });
    return { first: follower.subscribe(spec), stop: () => follower.dispose() };
  },
  status: (sessionId) => agentStatus.status(sessionId),
  onStatus: (listener) => agentStatus.subscribe(listener),
};
