/** Conservative arrival filtering: timestamps at/before the observed frontier are history. */
export type ToneMessage = { id: string; mine: boolean; created_at: string };
export type ToneState = {
  seen: Set<string>;
  frontier: number;
  floor: number;
  initialized: boolean;
  allowed: boolean;
};
export type ToneGate = {
  enabled: boolean;
  quiet: boolean;
  active: boolean;
  now: number;
};
export const initialToneState = (): ToneState => ({
  seen: new Set(),
  frontier: -Infinity,
  floor: -Infinity,
  initialized: false,
  allowed: false,
});
export function advanceTones(
  previous: ToneState,
  messages: ToneMessage[],
  gate: ToneGate,
): { state: ToneState; receive: boolean } {
  const allowed = gate.enabled && !gate.quiet && gate.active;
  const baseline = !previous.initialized || !allowed || !previous.allowed;
  const floor = baseline ? gate.now : previous.floor;
  let frontier = previous.frontier;
  let receive = false;
  const seen = new Set(previous.seen);
  for (const message of messages) {
    const time = Date.parse(message.created_at);
    if (
      !baseline &&
      !message.mine &&
      !seen.has(message.id) &&
      Number.isFinite(time) &&
      time > previous.frontier &&
      time > floor &&
      time <= gate.now &&
      gate.now - time <= 15000
    )
      receive = true;
    seen.add(message.id);
    if (Number.isFinite(time) && time <= gate.now)
      frontier = Math.max(frontier, time);
  }
  // Retain a bounded recent-ID cache; the time frontier also rejects evicted history.
  while (seen.size > 512) seen.delete(seen.values().next().value!);
  return {
    receive,
    state: {
      seen,
      frontier,
      floor,
      initialized: previous.initialized || messages.length > 0,
      allowed,
    },
  };
}
