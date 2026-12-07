import type { BrowserTabInfo } from '../electron/browser-protocol';
import type { AgentEngine, AttachmentItem, PermissionMode } from './types/pi';

export interface NewChatDraft {
  text?: string;
  attachments?: AttachmentItem[];
  projectId?: string;
  browserTarget?: BrowserTabInfo | null;
  permissionMode?: PermissionMode;
  engine?: AgentEngine;
}

export type NewChatDrafts = Record<string, NewChatDraft | undefined>;

// The entry point identifies the draft. Changing its selected project does not
// move its contents into a different draft.
export function newChatDraftKey(sourceProjectId?: string | null): string {
  return sourceProjectId ? `project:${sourceProjectId}` : 'new-chat';
}

export function patchNewChatDraft(drafts: NewChatDrafts, key: string, patch: NewChatDraft): NewChatDrafts {
  return { ...drafts, [key]: { ...drafts[key], ...patch } };
}

export function consumeNewChatDraft(
  drafts: NewChatDrafts, key: string, sentText: string, sentAttachments: AttachmentItem[],
): NewChatDrafts {
  const current = drafts[key];
  if (!current || (current.text ?? '').trim() !== sentText.trim()) return drafts;
  if (current.attachments !== sentAttachments && (current.attachments?.length || sentAttachments.length)) {
    return drafts;
  }
  const next = { ...drafts };
  delete next[key];
  return next;
}
