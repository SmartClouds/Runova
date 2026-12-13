/** The words the orchestrator's screens share. What the phone says too is in the core. */

export {
  memberName,
  PAUSE_TITLES,
  plural,
  runDuration as duration,
  runPhaseText as phaseText,
  runSeatStatus as seatStatus,
  runTaskStatus as taskStatus,
  type SeatStatus,
  STAGE_INFO,
  type StatusText,
  seatCli,
  stageProgress,
  tasksInOrder as inOrder,
  teamSize,
  tokensText,
} from '@runova/core';
export { mergeRuns, type RunInfo, runInfo } from '@shared/orchestratorRuns';

export function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function day(at: number, now = Date.now()): string {
  const midnight = (time: number): number => new Date(time).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  const date = new Date(at);
  const thisYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString([], {
    day: 'numeric',
    month: 'short',
    ...(thisYear ? {} : { year: 'numeric' }),
  });
}
