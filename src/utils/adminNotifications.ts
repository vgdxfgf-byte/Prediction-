import { auth } from '../firebase';
import type { AdminNotificationConfig } from '../types';

export type BrowserNotificationPermission = 'granted' | 'denied' | 'default' | 'unsupported';

let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;

export function getBrowserNotificationPermission(): BrowserNotificationPermission {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  return Notification.permission;
}

export function registerAdminNotificationSW(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve(null);
  }
  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .getRegistration('/')
      .then(existing => {
        if (existing) return existing;
        return navigator.serviceWorker.register('/sw-notify.js', { scope: '/' });
      })
      .catch(() => null);
  }
  return swRegistrationPromise;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  try {
    await registerAdminNotificationSW();
    const permission = await Notification.requestPermission();
    return permission;
  } catch {
    return Notification.permission;
  }
}

export function playAdminAlertTone(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    // Pleasant crisp two-tone notification chime
    const notes = [
      { freq: 880, start: 0, dur: 0.12 },
      { freq: 1174.66, start: 0.13, dur: 0.18 }
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);
      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(0.16, now + note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.start);
      osc.stop(now + note.start + note.dur + 0.02);
    }

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 600);
  } catch {
    // Browser autoplay policy may block audio before first user gesture
  }
}

export function vibrateAdminPhone(): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate([220, 100, 220]);
    } catch {
      // Ignore unsupported devices
    }
  }
}

export async function triggerLocalAdminChatAlert(params: {
  chatId: string;
  senderName: string;
  messageText: string;
  browserEnabled: boolean;
  soundEnabled: boolean;
  onSelectChat?: (chatId: string) => void;
}): Promise<void> {
  if (params.soundEnabled) {
    playAdminAlertTone();
    vibrateAdminPhone();
  }

  if (!params.browserEnabled) return;
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted') return;

  const title = `New ID Chat: ${params.senderName}`;
  const body = params.messageText.slice(0, 140) || 'Sent a new message';
  const targetUrl = `/?tab=id_chats&chatId=${encodeURIComponent(params.chatId)}#admin`;

  try {
    const reg = await registerAdminNotificationSW();
    if (reg && typeof reg.showNotification === 'function') {
      const options: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
        body,
        tag: `apx-id-chat-${params.chatId}`,
        renotify: true,
        vibrate: [220, 100, 220],
        data: {
          chatId: params.chatId,
          url: targetUrl
        }
      };
      await reg.showNotification(title, options);
      return;
    }
  } catch {
    // Fall back to Window Notification constructor on desktop browsers
  }

  try {
    const notif = new Notification(title, {
      body,
      tag: `apx-id-chat-${params.chatId}`
    });
    notif.onclick = () => {
      window.focus();
      params.onSelectChat?.(params.chatId);
      notif.close();
    };
  } catch {
    // Mobile browsers that block direct Notification constructor without SW
  }
}

export function generatePrivateNtfyTopic(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(10);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let suffix = '';
  for (let i = 0; i < bytes.length; i++) {
    suffix += alphabet[bytes[i] % alphabet.length];
  }
  return `apexpredict-admin-${suffix}`;
}

async function getAdminFirebaseIdToken(): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken();
  } catch {
    return null;
  }
}

export async function syncAdminNotificationConfigToServer(
  config: Omit<AdminNotificationConfig, 'updatedAt'> & { telegramBotToken?: string }
): Promise<{ success: boolean; hasTelegramToken?: boolean; error?: string }> {
  const idToken = await getAdminFirebaseIdToken();
  if (!idToken) {
    return { success: false, error: 'Admin sign-in required' };
  }
  try {
    const res = await fetch('/api/admin/notification-config', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify(config)
    });
    const data = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      hasTelegramToken?: boolean;
      error?: string;
    };
    if (!res.ok || !data.success) {
      return { success: false, error: data.error || 'Unable to sync phone push settings' };
    }
    return { success: true, hasTelegramToken: Boolean(data.hasTelegramToken) };
  } catch {
    return { success: false, error: 'Network error while syncing phone push settings' };
  }
}

export async function fetchServerAdminNotificationStatus(): Promise<{
  hasTelegramToken: boolean;
  envNtfyConfigured: boolean;
  envTelegramConfigured: boolean;
}> {
  const idToken = await getAdminFirebaseIdToken();
  if (!idToken) {
    return { hasTelegramToken: false, envNtfyConfigured: false, envTelegramConfigured: false };
  }
  try {
    const res = await fetch('/api/admin/notification-config', {
      headers: { Authorization: `Bearer ${idToken}` }
    });
    if (!res.ok) {
      return { hasTelegramToken: false, envNtfyConfigured: false, envTelegramConfigured: false };
    }
    const data = (await res.json().catch(() => ({}))) as {
      hasTelegramToken?: boolean;
      envNtfyConfigured?: boolean;
      envTelegramConfigured?: boolean;
    };
    return {
      hasTelegramToken: Boolean(data.hasTelegramToken),
      envNtfyConfigured: Boolean(data.envNtfyConfigured),
      envTelegramConfigured: Boolean(data.envTelegramConfigured)
    };
  } catch {
    return { hasTelegramToken: false, envNtfyConfigured: false, envTelegramConfigured: false };
  }
}

export async function sendTestAdminPhonePush(
  overrideConfig?: Partial<AdminNotificationConfig> & { telegramBotToken?: string }
): Promise<{
  success: boolean;
  deliveredChannels?: string[];
  errors?: string[];
  error?: string;
}> {
  const idToken = await getAdminFirebaseIdToken();
  if (!idToken) {
    return { success: false, error: 'Admin sign-in required' };
  }
  try {
    const res = await fetch('/api/admin/notification-test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify(overrideConfig || {})
    });
    const data = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      deliveredChannels?: string[];
      errors?: string[];
      error?: string;
    };
    return {
      success: Boolean(res.ok && data.success),
      deliveredChannels: Array.isArray(data.deliveredChannels) ? data.deliveredChannels : [],
      errors: Array.isArray(data.errors) ? data.errors : [],
      error: data.error
    };
  } catch {
    return { success: false, error: 'Unable to reach notification server' };
  }
}

export async function notifyAdminOfNewIdChat(payload: {
  chatId: string;
  senderName: string;
  username?: string;
  requestedUsername?: string;
  contactInfo?: string;
  messageText: string;
  hasPhoto?: boolean;
}): Promise<void> {
  try {
    await fetch('/api/notify/id-chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true
    });
  } catch {
    // Non-blocking: chat message is already safely saved in Firestore
  }
}
