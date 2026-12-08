import type { ResidentProfile } from './residents.js';

export const PUBLIC_GROUP_ID = 'group_public';
export const PUBLIC_GROUP_NAME = '幸福巷一家亲';
export const MAX_CUSTOM_GROUPS_PER_ACCOUNT = 3;
export const MAX_PHONE_MESSAGES_PER_THREAD = 200;
export const MAX_MENTION_RESPONDERS = 3;

export type PhoneThreadKind = 'public_group' | 'custom_group' | 'dm';
export type PhoneSenderKind = 'player' | 'resident' | 'system';

export interface PhoneThread {
  id: string;
  kind: PhoneThreadKind;
  title: string;
  ownerAccountId: string | null;
  /** Resident IDs participating in this thread (excludes the player account). */
  memberIds: string[];
  createdAt: number;
  updatedAt: number;
  lastMessagePreview?: string;
  lastMessageAt?: number;
}

export interface PhoneMessage {
  id: number;
  threadId: string;
  senderKind: PhoneSenderKind;
  senderId: string;
  senderName: string;
  content: string;
  /** Optional landmark for the "[去瞅瞅]" jump button on public street witness posts. */
  landmarkId?: string | null;
  createdAt: number;
}

export interface PhoneTypingEvent {
  threadId: string;
  residentId: string;
  residentName: string;
  typing: boolean;
}

export type StreetFeedCategory = 'life_event' | 'mini_arc' | 'resolved' | 'police_tip';

export interface StreetFeedItem {
  id: string;
  category: StreetFeedCategory;
  authorId: string;
  authorName: string;
  content: string;
  landmarkId: string | null;
  landmarkName: string | null;
  residentIds: string[];
  createdAt: number;
  clockText: string;
}

export function hasResidentPhone(profile: Pick<ResidentProfile, 'cognitive'>): boolean {
  return profile.cognitive.lookupStyle !== 'no_phone';
}

export function dmThreadIdFor(accountId: string, residentId: string): string {
  return `dm:${accountId}:${residentId}`;
}

/** Extract the first http(s) URL from a chat message, stopping cleanly before CJK text or trailing punctuation. */
export function extractFirstHttpUrl(text: string): string | null {
  const match = text.match(/https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/i);
  if (!match) return null;
  let raw = match[0].replace(/[.,;:!?)'"\]]+$/g, '');
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    raw = u.toString();
    return raw;
  } catch {
    return null;
  }
}
