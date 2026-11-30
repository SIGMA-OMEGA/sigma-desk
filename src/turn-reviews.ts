import type { TurnChangesRecord, UIMessage } from './types/pi';

/** Match snapshots to the reply that produced them, even after message IDs are rebuilt on reload. */
export function matchTurnReviews(messages: UIMessage[], records: TurnChangesRecord[]): Map<string, TurnChangesRecord> {
  const replies = messages.filter((message) => message.role === 'assistant' && !message.isStreaming);
  const byTimestamp = new Map(replies.map((message) => [message.timestamp, message]));
  const matched = new Map<string, TurnChangesRecord>();
  for (const record of records) {
    if (record.assistantAt === undefined) continue;
    const reply = byTimestamp.get(record.assistantAt);
    if (reply) matched.set(reply.id, record);
  }
  for (const record of records) {
    if (record.assistantAt !== undefined) continue;
    // Legacy snapshots did not store a reply timestamp. Never guess for a known timestamp
    // that is absent from the timeline, e.g. after editing and branching a conversation.
    let nearest: UIMessage | undefined;
    for (const reply of replies) {
      if (reply.timestamp > record.capturedAt || reply.timestamp < (record.startedAt ?? 0)) continue;
      if (!nearest || reply.timestamp >= nearest.timestamp) nearest = reply;
    }
    if (nearest && !matched.has(nearest.id)) matched.set(nearest.id, record);
  }
  return matched;
}
