import type { LiveUpdate } from '@/lib/account/monitoring';
import { connectHub, type LiveState } from '../hub';

export type { LiveState } from '../hub';

export interface LiveHandlers {
  updated: (update: LiveUpdate) => void;
  /** A scope's monitors were added, changed or removed, or the page came back: read them again. */
  changed: () => void;
  state: (state: LiveState) => void;
}

/** What the notifications hub says about online monitors (E57). */
export const connectMonitoringHub = (handlers: LiveHandlers): (() => void) =>
  connectHub({
    on: { CloudMonitorUpdated: handlers.updated, CloudMonitorsChanged: () => handlers.changed() },
    connected: (again) => {
      if (again) handlers.changed();
    },
    state: handlers.state,
  });
