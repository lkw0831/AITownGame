/** Shared types, constants and pure helpers for TownDatabase and its modules. */
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import path from 'node:path';
import {
  isValidGender,
  isValidOutfitColor,
  type AccountProfile,
  type PhoneMessage,
  type PhoneSenderKind,
} from '@aitown/shared';

export interface AccountRow {
  id: string;
  username: string;
  password_hash: string;
  display_name: string;
  gender?: string;
  outfit_color: string;
  last_x: number;
  last_y: number;
  last_floor: number;
  pocket_cash?: number;
}

export interface PhoneThreadRow {
  id: string;
  kind: string;
  title: string;
  owner_account_id: string | null;
  member_ids: string;
  created_at: number;
  updated_at: number;
}

export interface PhoneMessageRow {
  id: number;
  thread_id: string;
  sender_kind: string;
  sender_id: string;
  sender_name: string;
  content: string;
  landmark_id: string | null;
  created_at: number;
}

export function rowToPhoneMessage(row: PhoneMessageRow): PhoneMessage {
  return {
    id: row.id,
    threadId: row.thread_id,
    senderKind: row.sender_kind as PhoneSenderKind,
    senderId: row.sender_id,
    senderName: row.sender_name,
    content: row.content,
    landmarkId: row.landmark_id,
    createdAt: row.created_at,
  };
}

export function rowToProfile(row: AccountRow): AccountProfile {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    gender: isValidGender(row.gender) ? row.gender : 'male',
    outfitColor: isValidOutfitColor(row.outfit_color) ? row.outfit_color : 'olive',
    lastX: row.last_x,
    lastY: row.last_y,
    lastFloor: row.last_floor,
    pocketCash: Math.max(0, Math.floor(row.pocket_cash ?? 0)),
  };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hex] = stored.split(':');
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export function loadOrCreateAuthSecret(dataDir: string, envSecret?: string): string {
  if (envSecret && envSecret.length >= 16) return envSecret;
  fsSync.mkdirSync(dataDir, { recursive: true });
  const secretPath = path.join(dataDir, '.auth_secret');
  if (fsSync.existsSync(secretPath)) {
    const saved = fsSync.readFileSync(secretPath, 'utf8').trim();
    if (saved.length >= 32) return saved;
  }
  const fresh = crypto.randomBytes(32).toString('hex');
  fsSync.writeFileSync(secretPath, fresh, { mode: 0o600 });
  return fresh;
}

export interface StoredLlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Optional dedicated dialogue LLM (chat tier); empty fields inherit from behavior LLM above. */
  chatBaseUrl?: string;
  chatApiKey?: string;
  chatModel?: string;
}

export interface StoredCinemaConfig {
  baseUrl: string;
  username: string;
  password: string;
  token: string;
  moviePaths: string;
  tvPaths: string;
  musicPaths: string;
}
