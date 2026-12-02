import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ServerAdminNotificationConfig } from './seedData.ts';

const BOOTSTRAPPED_ADMIN_EMAIL = 'vgdxfgf@gmail.com';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const NTFY_BASE_URL = 'https://ntfy.sh';
const TELEGRAM_API_BASE = 'https://api.telegram.org';

const NTFY_TOPIC_REGEX = /^[a-zA-Z0-9_-]{6,64}$/;
const TELEGRAM_TOKEN_REGEX = /^[0-9]{6,15}:[A-Za-z0-9_-]{25,60}$/;
const TELEGRAM_CHAT_ID_REGEX = /^-?[0-9]{5,20}$/;

let cachedProjectId: string | null = null;
let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

function getFirebaseProjectId(): string {
  if (cachedProjectId) return cachedProjectId;
  try {
    const raw = fs.readFileSync(path.join(process.cwd(), 'firebase-applet-config.json'), 'utf-8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    cachedProjectId = typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
  } catch {
    cachedProjectId = '';
  }
  return cachedProjectId;
}

async function getGoogleSecureTokenCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && cachedCerts.expiresAt > now) {
    return cachedCerts.certs;
  }
  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) {
    throw new Error(`Failed to fetch Firebase signing certs (${resp.status})`);
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSeconds = maxAgeMatch ? Math.min(21600, Math.max(300, Number(maxAgeMatch[1]))) : 3600;
  cachedCerts = { certs, expiresAt: now + ttlSeconds * 1000 };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const raw = Buffer.from(segment, 'base64url').toString('utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function verifyFirebaseAdminIdToken(
  idToken: string
): Promise<{ uid: string; email: string } | null> {
  const projectId = getFirebaseProjectId();
  if (!projectId) return null;

  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  }>(payloadB64);

  if (!header || !payload) return null;
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) return null;
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) return null;
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;
  if (payload.email_verified !== true) return null;
  if (typeof payload.email !== 'string' || payload.email.toLowerCase() !== BOOTSTRAPPED_ADMIN_EMAIL) {
    return null;
  }

  try {
    const certs = await getGoogleSecureTokenCerts();
    const certPem = certs[header.kid];
    if (!certPem) {
      // Force one refresh in case Google rotated keys
      cachedCerts = null;
      const refreshed = await getGoogleSecureTokenCerts();
      const refreshedPem = refreshed[header.kid];
      if (!refreshedPem) return null;
      const verifier = crypto.createVerify('RSA-SHA256');
      verifier.update(`${headerB64}.${payloadB64}`);
      verifier.end();
      const valid = verifier.verify(refreshedPem, Buffer.from(sigB64, 'base64url'));
      return valid ? { uid: payload.sub, email: payload.email.toLowerCase() } : null;
    }

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const valid = verifier.verify(certPem, Buffer.from(sigB64, 'base64url'));
    return valid ? { uid: payload.sub, email: payload.email.toLowerCase() } : null;
  } catch {
    return null;
  }
}

export function sanitizeNtfyTopic(topic: unknown): string {
  if (typeof topic !== 'string') return '';
  const trimmed = topic.trim();
  return NTFY_TOPIC_REGEX.test(trimmed) ? trimmed : '';
}

export function sanitizeTelegramBotToken(token: unknown): string {
  if (typeof token !== 'string') return '';
  const trimmed = token.trim();
  return TELEGRAM_TOKEN_REGEX.test(trimmed) ? trimmed : '';
}

export function sanitizeTelegramChatId(chatId: unknown): string {
  if (typeof chatId !== 'string') return '';
  const trimmed = chatId.trim();
  return TELEGRAM_CHAT_ID_REGEX.test(trimmed) ? trimmed : '';
}

function stripHeaderControlChars(value: string, maxLen: number): string {
  return value.replace(/[\r\n\t\x00-\x1F\x7F]+/g, ' ').trim().slice(0, maxLen);
}

export function getEffectivePushChannels(config: ServerAdminNotificationConfig): {
  ntfyTopic: string;
  telegramBotToken: string;
  telegramChatId: string;
  envNtfyConfigured: boolean;
  envTelegramConfigured: boolean;
} {
  const envNtfyTopic = sanitizeNtfyTopic(process.env.ADMIN_NTFY_TOPIC || '');
  const envTgToken = sanitizeTelegramBotToken(process.env.ADMIN_TELEGRAM_BOT_TOKEN || '');
  const envTgChatId = sanitizeTelegramChatId(process.env.ADMIN_TELEGRAM_CHAT_ID || '');

  const ntfyTopic = config.ntfyEnabled
    ? sanitizeNtfyTopic(config.ntfyTopic) || envNtfyTopic
    : envNtfyTopic;

  const telegramBotToken = config.telegramEnabled
    ? sanitizeTelegramBotToken(config.telegramBotToken) || envTgToken
    : envTgToken;

  const telegramChatId = config.telegramEnabled
    ? sanitizeTelegramChatId(config.telegramChatId) || envTgChatId
    : envTgChatId;

  return {
    ntfyTopic,
    telegramBotToken,
    telegramChatId,
    envNtfyConfigured: Boolean(envNtfyTopic),
    envTelegramConfigured: Boolean(envTgToken && envTgChatId)
  };
}

export async function dispatchAdminPhonePush(params: {
  config: ServerAdminNotificationConfig;
  title: string;
  body: string;
  clickUrl?: string;
  tags?: string;
}): Promise<{ deliveredChannels: string[]; errors: string[] }> {
  const deliveredChannels: string[] = [];
  const errors: string[] = [];

  if (!params.config.enabled) {
    return { deliveredChannels, errors };
  }

  const effective = getEffectivePushChannels(params.config);
  const safeTitle = stripHeaderControlChars(params.title, 120) || 'ApexPredict Admin Alert';
  const safeBody = params.body.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]+/g, '').trim().slice(0, 600);
  const safeClickUrl =
    params.clickUrl && /^https?:\/\/[a-zA-Z0-9._~:/?#[\]@!$&'()*+,;=%-]+$/.test(params.clickUrl)
      ? params.clickUrl.slice(0, 300)
      : undefined;

  const tasks: Promise<void>[] = [];

  if (effective.ntfyTopic) {
    tasks.push(
      (async () => {
        try {
          const headers: Record<string, string> = {
            Title: safeTitle,
            Priority: '4',
            Tags: stripHeaderControlChars(params.tags || 'speech_balloon,bell', 60)
          };
          if (safeClickUrl) {
            headers.Click = safeClickUrl;
          }
          const resp = await fetch(`${NTFY_BASE_URL}/${encodeURIComponent(effective.ntfyTopic)}`, {
            method: 'POST',
            headers,
            body: safeBody,
            signal: AbortSignal.timeout(7000)
          });
          if (!resp.ok) {
            errors.push(`ntfy push failed (HTTP ${resp.status})`);
            return;
          }
          deliveredChannels.push('ntfy');
        } catch (err) {
          errors.push(`ntfy push error: ${err instanceof Error ? err.message : 'unreachable'}`);
        }
      })()
    );
  }

  if (effective.telegramBotToken && effective.telegramChatId) {
    tasks.push(
      (async () => {
        try {
          const text = safeClickUrl
            ? `${safeTitle}\n\n${safeBody}\n\nOpen Admin: ${safeClickUrl}`
            : `${safeTitle}\n\n${safeBody}`;
          const resp = await fetch(
            `${TELEGRAM_API_BASE}/bot${effective.telegramBotToken}/sendMessage`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                chat_id: effective.telegramChatId,
                text,
                disable_web_page_preview: true
              }),
              signal: AbortSignal.timeout(7000)
            }
          );
          if (!resp.ok) {
            errors.push(`Telegram push failed (HTTP ${resp.status})`);
            return;
          }
          deliveredChannels.push('telegram');
        } catch (err) {
          errors.push(`Telegram push error: ${err instanceof Error ? err.message : 'unreachable'}`);
        }
      })()
    );
  }

  await Promise.all(tasks);
  return { deliveredChannels, errors };
}
