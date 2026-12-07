// Only CLI readiness and the user's model settings belong on the first prompt's critical path.
export async function sendPreparedPrompt<State>(
  pending: { cancelled: boolean },
  prepare: () => Promise<State>,
  send: () => Promise<unknown> | undefined,
  sync: (state: State) => void,
): Promise<void> {
  const state = await prepare();
  const sent = pending.cancelled ? undefined : send();
  // Sync the UI even if a user cancels after the CLI has connected.
  sync(state);
  await sent;
}
