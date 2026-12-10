import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  limit,
  onSnapshot,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  runTransaction,
  serverTimestamp,
  Timestamp,
  type Unsubscribe
} from 'firebase/firestore';
import {
  createUserWithEmailAndPassword,
  deleteUser as deleteFirebaseAuthUser,
  EmailAuthProvider,
  linkWithCredential,
  linkWithPhoneNumber,
  reauthenticateWithCredential,
  reauthenticateWithPhoneNumber,
  reauthenticateWithPopup,
  RecaptchaVerifier,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  unlink,
  updatePassword,
  type ConfirmationResult,
  type User as FirebaseAuthUser
} from 'firebase/auth';
import { auth, db, getSecondaryAuth, googleProvider, handleFirestoreError, OperationType } from '../firebase';
import type {
  User,
  Prediction,
  Bet,
  ParlayBet,
  ParlayLeg,
  Transaction,
  DepositRequest,
  WithdrawalRequest,
  CoinAdjustmentLog,
  PaymentGatewayConfig,
  WhatsAppSupportConfig,
  AdminNotificationConfig,
  PredictionStatus,
  IdChatThread,
  IdChatMessage,
  IdChatStatus,
  RedeemCode
} from '../types';
import { isClosingTimePassed } from '../utils/marketTiming';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'vgdxfgf@gmail.com';

function toIso(value: unknown): string {
  if (!value) return new Date().toISOString();
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

export const SYNTHETIC_USER_DOMAIN = 'users.apexpredict.app';

export function sanitizeId(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned.slice(0, 128) || `id_${Date.now()}`;
}

export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@+/, '');
}

export function usernameToInternalEmail(username: string): string {
  const clean = sanitizeId(normalizeUsername(username).toLowerCase());
  return `${clean}@${SYNTHETIC_USER_DOMAIN}`;
}

export function deriveFirebasePassword(rawPassword: string): string {
  return `ApexKey#${rawPassword.trim()}`;
}

export function normalizePhoneToE164(rawPhone: string, countryCode = '+91'): string {
  const trimmed = (rawPhone || '').trim();
  if (!trimmed) return '';
  let compact = trimmed.replace(/[\s\-()]/g, '');
  if (compact.startsWith('00')) {
    compact = `+${compact.slice(2)}`;
  }
  if (!compact.startsWith('+')) {
    const cleanCode = `+${(countryCode || '+91').replace(/\D/g, '') || '91'}`;
    let digits = compact.replace(/\D/g, '');
    // Strip leading zero for 11-digit local numbers like 09876543210
    if (digits.length === 11 && digits.startsWith('0')) {
      digits = digits.slice(1);
    }
    compact = `${cleanCode}${digits}`;
  } else {
    compact = `+${compact.slice(1).replace(/\D/g, '')}`;
  }
  return /^\+[1-9]\d{7,14}$/.test(compact) ? compact : '';
}

export function looksLikePhoneInput(raw: string): boolean {
  const compact = (raw || '').trim().replace(/[\s\-()]/g, '');
  return /^\+?\d{8,15}$/.test(compact);
}

export async function hashPhoneE164(e164Phone: string): Promise<string> {
  const normalized = e164Phone.trim();
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    const data = new TextEncoder().encode(`apexpredict_phone_v1:${normalized}`);
    const digest = await window.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < normalized.length; i++) {
    const c = normalized.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return `ph_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}_${normalized.length}`;
}

let activeRecaptchaVerifier: RecaptchaVerifier | null = null;

export function clearPhoneRecaptchaVerifier(containerId = 'firebase-recaptcha-container'): void {
  if (activeRecaptchaVerifier) {
    try {
      activeRecaptchaVerifier.clear();
    } catch {
      // Ignore already-cleared widget
    }
    activeRecaptchaVerifier = null;
  }
  if (typeof document !== 'undefined') {
    const el = document.getElementById(containerId);
    if (el) el.replaceChildren();
  }
}

async function createAndRenderRecaptchaVerifier(
  containerId = 'firebase-recaptcha-container',
  size: 'invisible' | 'normal' = 'invisible'
): Promise<RecaptchaVerifier> {
  clearPhoneRecaptchaVerifier(containerId);
  if (typeof document === 'undefined') {
    throw new Error('Phone verification must run in a browser environment');
  }
  const host = document.getElementById(containerId);
  if (!host) {
    throw new Error('Verification widget container is not ready. Please try again.');
  }
  const slot = document.createElement('div');
  host.replaceChildren(slot);

  auth.languageCode = auth.languageCode || 'en';
  const verifier = new RecaptchaVerifier(auth, slot, {
    size
  });
  activeRecaptchaVerifier = verifier;
  await verifier.render();
  return verifier;
}

async function runWithPhoneRecaptcha<T>(
  containerId: string,
  action: (verifier: RecaptchaVerifier) => Promise<T>
): Promise<T> {
  try {
    const invisibleVerifier = await createAndRenderRecaptchaVerifier(containerId, 'invisible');
    return await action(invisibleVerifier);
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    console.error('[Firebase Phone Auth Error]', { code, err });
    if (
      code === 'auth/internal-error' ||
      code === 'auth/captcha-check-failed' ||
      code === 'auth/invalid-app-credential'
    ) {
      // Fallback: render visible 'normal' reCAPTCHA checkbox inside the container in case invisible reCAPTCHA is blocked in an embedded iframe
      try {
        const normalVerifier = await createAndRenderRecaptchaVerifier(containerId, 'normal');
        return await action(normalVerifier);
      } catch (retryErr) {
        console.error('[Firebase Phone Auth Normal reCAPTCHA Retry Error]', retryErr);
        throw retryErr;
      }
    }
    throw err;
  }
}

function mapUserDoc(id: string, data: Record<string, unknown>): User {
  return {
    id: String(data.id || id),
    username: String(data.username || ''),
    passwordHash: '',
    fullName: String(data.fullName || 'Player'),
    coins: Number(data.coins ?? 0),
    status: data.status === 'suspended' ? 'suspended' : 'active',
    createdAt: toIso(data.createdAt),
    lastLogin: data.lastLogin ? String(data.lastLogin) : undefined,
    notes: data.notes ? String(data.notes) : undefined,
    ownerUid: data.ownerUid ? String(data.ownerUid) : undefined,
    customPaymentGateway: (data.customPaymentGateway as PaymentGatewayConfig | null | undefined) ?? null
  };
}

export const MIN_BET_LIMIT = 500;
export const MAX_BET_LIMIT = 100000;
export const DEFAULT_YES_ODDS = 1.8;
export const DEFAULT_NO_ODDS = 1.8;
export const MIN_DEPOSIT_AMOUNT = 1000;

export function normalizeBetLimits(minVal: unknown, maxVal: unknown): { minBet: number; maxBet: number } {
  const rawMin = Number(minVal ?? MIN_BET_LIMIT);
  const rawMax = Number(maxVal ?? MAX_BET_LIMIT);
  const minBet = !Number.isFinite(rawMin) || rawMin < MIN_BET_LIMIT ? MIN_BET_LIMIT : Math.min(MAX_BET_LIMIT, rawMin);
  const maxBet =
    !Number.isFinite(rawMax) || rawMax < minBet || rawMax <= 10000 || rawMax > MAX_BET_LIMIT
      ? MAX_BET_LIMIT
      : rawMax;
  return { minBet, maxBet };
}

export function normalizeOdds(val: unknown, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 1) return fallback;
  return Math.round(Math.min(50, Math.max(1.01, num)) * 100) / 100;
}

function mapPredictionDoc(id: string, data: Record<string, unknown>): Prediction {
  const { minBet, maxBet } = normalizeBetLimits(data.minBet, data.maxBet);
  const status = (data.status as PredictionStatus) || 'open';
  return {
    id: String(data.id || id),
    title: String(data.title || ''),
    subtitle: String(data.subtitle || ''),
    category: data.category as Prediction['category'],
    yesOdds: normalizeOdds(data.yesOdds, DEFAULT_YES_ODDS),
    noOdds: normalizeOdds(data.noOdds, DEFAULT_NO_ODDS),
    minBet,
    maxBet,
    closingTime: String(data.closingTime || new Date().toISOString()),
    status,
    outcome: (data.outcome as Prediction['outcome']) ?? null,
    totalYesVolume: Number(data.totalYesVolume ?? 0),
    totalNoVolume: Number(data.totalNoVolume ?? 0),
    totalParticipants: Number(data.totalParticipants ?? 0),
    createdAt: toIso(data.createdAt),
    settledAt: data.settledAt ? String(data.settledAt) : undefined,
    settledBy: data.settledBy ? String(data.settledBy) : undefined,
    iconName: data.iconName ? String(data.iconName) : undefined,
    description: data.description ? String(data.description) : undefined,
    cricketMatchId: data.cricketMatchId ? String(data.cricketMatchId) : undefined,
    cricketLeagueId: data.cricketLeagueId ? String(data.cricketLeagueId) : undefined
  };
}

function mapBetDoc(id: string, data: Record<string, unknown>): Bet {
  return {
    id: String(data.id || id),
    userId: String(data.userId || ''),
    username: String(data.username || ''),
    predictionId: String(data.predictionId || ''),
    predictionTitle: String(data.predictionTitle || ''),
    predictionCategory: data.predictionCategory as Bet['predictionCategory'],
    choice: data.choice === 'NO' ? 'NO' : 'YES',
    odds: Number(data.odds ?? 1),
    amount: Number(data.amount ?? 0),
    potentialWinnings: Number(data.potentialWinnings ?? 0),
    actualWinnings: Number(data.actualWinnings ?? 0),
    result: (data.result as Bet['result']) || 'pending',
    createdAt: toIso(data.createdAt),
    settledAt: data.settledAt ? String(data.settledAt) : undefined,
    transactionId: String(data.transactionId || ''),
    ownerUid: data.ownerUid ? String(data.ownerUid) : undefined
  };
}

function mapParlayBetDoc(id: string, data: Record<string, unknown>): ParlayBet {
  const rawLegs = Array.isArray(data.legs) ? data.legs : [];
  const legs: ParlayLeg[] = rawLegs.map(item => {
    const l = (item || {}) as Record<string, unknown>;
    return {
      predictionId: String(l.predictionId || ''),
      predictionTitle: String(l.predictionTitle || ''),
      predictionCategory: (l.predictionCategory as ParlayLeg['predictionCategory']) || 'Cricket',
      choice: l.choice === 'NO' ? 'NO' : 'YES',
      odds: Number(l.odds ?? 1),
      status: (l.status as ParlayLeg['status']) || 'pending',
      closingTime: String(l.closingTime || ''),
      outcome: (l.outcome as ParlayLeg['outcome']) ?? null
    };
  });

  return {
    id: String(data.id || id),
    userId: String(data.userId || ''),
    ownerUid: data.ownerUid ? String(data.ownerUid) : undefined,
    username: String(data.username || ''),
    legs,
    legCount: Number(data.legCount ?? legs.length),
    combinedOdds: Number(data.combinedOdds ?? 1),
    effectiveOdds: Number(data.effectiveOdds ?? data.combinedOdds ?? 1),
    amount: Number(data.amount ?? 0),
    potentialWinnings: Number(data.potentialWinnings ?? 0),
    actualWinnings: Number(data.actualWinnings ?? 0),
    result: (data.result as ParlayBet['result']) || 'pending',
    createdAt: toIso(data.createdAt),
    settledAt: data.settledAt ? String(data.settledAt) : undefined,
    transactionId: String(data.transactionId || '')
  };
}

function mapTransactionDoc(id: string, data: Record<string, unknown>): Transaction {
  return {
    id: String(data.id || id),
    userId: String(data.userId || ''),
    username: String(data.username || ''),
    type: data.type as Transaction['type'],
    amount: Number(data.amount ?? 0),
    balanceBefore: Number(data.balanceBefore ?? 0),
    balanceAfter: Number(data.balanceAfter ?? 0),
    status: (data.status as Transaction['status']) || 'completed',
    description: String(data.description || ''),
    createdAt: toIso(data.createdAt),
    referenceId: data.referenceId ? String(data.referenceId) : undefined
  };
}

function mapDepositDoc(id: string, data: Record<string, unknown>): DepositRequest {
  return {
    id: String(data.id || id),
    userId: String(data.userId || ''),
    username: String(data.username || ''),
    amount: Number(data.amount ?? 0),
    paymentMethod: String(data.paymentMethod || ''),
    referenceNumber: String(data.referenceNumber || ''),
    notes: data.notes ? String(data.notes) : undefined,
    status: (data.status as DepositRequest['status']) || 'pending',
    createdAt: toIso(data.createdAt),
    reviewedAt: data.reviewedAt ? String(data.reviewedAt) : undefined,
    reviewedBy: data.reviewedBy ? String(data.reviewedBy) : undefined,
    adminRemark: data.adminRemark ? String(data.adminRemark) : undefined,
    proofImageUrl: data.proofImageUrl ? String(data.proofImageUrl) : undefined,
    ownerUid: data.ownerUid ? String(data.ownerUid) : undefined
  };
}

function mapWithdrawalDoc(id: string, data: Record<string, unknown>): WithdrawalRequest {
  return {
    id: String(data.id || id),
    userId: String(data.userId || ''),
    username: String(data.username || ''),
    amount: Number(data.amount ?? 0),
    payoutMethod: String(data.payoutMethod || ''),
    payoutDetails: String(data.payoutDetails || ''),
    status: (data.status as WithdrawalRequest['status']) || 'pending',
    createdAt: toIso(data.createdAt),
    reviewedAt: data.reviewedAt ? String(data.reviewedAt) : undefined,
    reviewedBy: data.reviewedBy ? String(data.reviewedBy) : undefined,
    adminRemark: data.adminRemark ? String(data.adminRemark) : undefined,
    proofImageUrl: data.proofImageUrl ? String(data.proofImageUrl) : undefined,
    ownerUid: data.ownerUid ? String(data.ownerUid) : undefined
  };
}

function mapCoinLogDoc(id: string, data: Record<string, unknown>): CoinAdjustmentLog {
  return {
    id: String(data.id || id),
    userId: String(data.userId || ''),
    username: String(data.username || ''),
    adminId: String(data.adminId || ''),
    adminUsername: String(data.adminUsername || ''),
    type: (data.type as CoinAdjustmentLog['type']) || 'credit',
    amount: Number(data.amount ?? 0),
    previousBalance: Number(data.previousBalance ?? 0),
    newBalance: Number(data.newBalance ?? 0),
    reason: String(data.reason || ''),
    createdAt: toIso(data.createdAt)
  };
}

function mapIdChatDoc(id: string, data: Record<string, unknown>): IdChatThread {
  return {
    id: String(data.id || id),
    userId: data.userId ? String(data.userId) : undefined,
    ownerUid: data.ownerUid ? String(data.ownerUid) : undefined,
    username: data.username ? String(data.username) : undefined,
    visitorName: String(data.visitorName || 'Guest'),
    contactInfo: data.contactInfo ? String(data.contactInfo) : undefined,
    requestedUsername: data.requestedUsername ? String(data.requestedUsername) : undefined,
    status: (data.status as IdChatStatus) || 'open',
    lastMessage: String(data.lastMessage || ''),
    unreadByAdmin: Boolean(data.unreadByAdmin),
    unreadByUser: Boolean(data.unreadByUser),
    hiddenByAdmin: Boolean(data.hiddenByAdmin),
    issuedUsername: data.issuedUsername ? String(data.issuedUsername) : undefined,
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt)
  };
}

function mapIdChatMessageDoc(id: string, data: Record<string, unknown>): IdChatMessage {
  return {
    id: String(data.id || id),
    chatId: String(data.chatId || ''),
    senderRole: data.senderRole === 'admin' ? 'admin' : 'user',
    senderName: String(data.senderName || 'User'),
    text: String(data.text || ''),
    imageUrl: data.imageUrl ? String(data.imageUrl) : undefined,
    issuedUsername: data.issuedUsername ? String(data.issuedUsername) : undefined,
    issuedPassword: data.issuedPassword ? String(data.issuedPassword) : undefined,
    createdAt: toIso(data.createdAt)
  };
}

function formatAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  if (code === 'auth/popup-closed-by-user') return 'Google sign-in popup was closed. Please try again.';
  if (code === 'auth/cancelled-popup-request') return 'Another sign-in popup was already open. Please try again.';
  if (code === 'auth/popup-blocked') return 'Popup was blocked by your browser. Please allow popups and try again.';
  if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
    return 'Enable Phone and Email/Password providers in Firebase Console → Authentication → Sign-in method.';
  }
  if (code === 'auth/billing-not-enabled') {
    return 'SMS OTP requires Firebase Blaze billing or adding Test Phone Numbers in Firebase Console → Authentication → Sign-in method → Phone.';
  }
  if (code === 'auth/invalid-phone-number' || code === 'auth/missing-phone-number') {
    return 'Please enter a valid mobile number with country code (e.g. +91 9876543210).';
  }
  if (code === 'auth/invalid-verification-code') {
    return 'Incorrect 6-digit OTP code. Please check your SMS and try again.';
  }
  if (code === 'auth/code-expired' || code === 'auth/session-expired') {
    return 'OTP has expired. Please request a new OTP code.';
  }
  if (code === 'auth/captcha-check-failed' || code === 'auth/invalid-app-credential') {
    return `reCAPTCHA verification failed. Add "${window.location.hostname}" under Firebase Console → Authentication → Settings → Authorized domains.`;
  }
  if (code === 'auth/credential-already-in-use') {
    return 'This mobile number is already linked to another account.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'This username is already taken. Please choose another username.';
  }
  if (code === 'auth/quota-exceeded') {
    return 'SMS OTP quota exceeded for today. Please try again later or use a Firebase Test Phone Number.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/user-not-found' || code === 'auth/wrong-password') {
    return 'Invalid username/mobile number or password';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many attempts. Please wait a minute and try again.';
  }
  if (code === 'auth/internal-error') {
    const host = typeof window !== 'undefined' ? window.location.hostname : '';
    return `Phone OTP verification failed (auth/internal-error). Open the app directly in its own browser tab (outside iframe), ensure "${host}" is in Firebase Console → Authentication → Settings → Authorized domains, and verify Phone SMS billing or a Test Phone Number is set up.`;
  }
  if (code === 'auth/unauthorized-domain') {
    return `This domain (${window.location.hostname}) must be added under Firebase Console → Authentication → Settings → Authorized domains.`;
  }
  if (err instanceof Error) return err.message;
  return 'Authentication failed. Please try again.';
}

export async function checkIsFirebaseAdmin(authUser: FirebaseAuthUser): Promise<boolean> {
  if (!authUser.emailVerified) return false;
  if (authUser.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) return true;
  try {
    const snap = await getDoc(doc(db, 'admins', authUser.uid));
    return snap.exists();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `admins/${authUser.uid}`);
  }
}

export async function seedInitialFirestoreIfNeeded(): Promise<void> {
  const gwRef = doc(db, 'settings', 'paymentGateway');
  let gwSnap;
  try {
    gwSnap = await getDoc(gwRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'settings/paymentGateway');
  }

  const now = Date.now();
  if (!gwSnap.exists()) {
    const batch = writeBatch(db);

    batch.set(gwRef, {
      title: 'Official Admin Payment Gateway',
      instructions:
        'Transfer your exact amount to any active Official Admin Payment Gateway channel below, then enter your transaction reference ID.',
      channels: [
        { id: 'gw_upi', label: 'Admin UPI ID', value: 'apexpredict@icici', enabled: true },
        { id: 'gw_usdt', label: 'USDT TRC-20', value: 'TX9vK7m842jqp1y38aG98kL', enabled: true },
        {
          id: 'gw_bank',
          label: 'Bank Account / IMPS',
          value: 'ApexPredict Holdings • A/C 9028174650 • IFSC ICIC0001042',
          enabled: false
        }
      ],
      updatedAt: serverTimestamp()
    });

    batch.set(doc(db, 'settings', 'whatsappSupport'), {
      enabled: true,
      phoneNumber: '',
      buttonLabel: 'WhatsApp Support',
      defaultMessage: 'Hello Admin, I need assistance with my ApexPredict account.',
      updatedAt: serverTimestamp()
    });

    batch.set(doc(db, 'predictions', 'pred_1'), {
      id: 'pred_1',
      title: "Will India win today's cricket match against Australia?",
      subtitle: 'Border-Gavaskar Trophy · Match 2, Melbourne',
      category: 'Cricket',
      yesOdds: DEFAULT_YES_ODDS,
      noOdds: DEFAULT_NO_ODDS,
      minBet: MIN_BET_LIMIT,
      maxBet: MAX_BET_LIMIT,
      closingTime: new Date(now + 24 * 3600 * 1000).toISOString(),
      status: 'open',
      outcome: null,
      totalYesVolume: 0,
      totalNoVolume: 0,
      totalParticipants: 0,
      iconName: 'trophy',
      description:
        'Match resolves to YES if India wins outright. In case of tie/draw or rain washout without result, bets will be refunded.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    batch.set(doc(db, 'predictions', 'pred_2'), {
      id: 'pred_2',
      title: "Will Real Madrid win today's UEFA Champions League clash?",
      subtitle: 'UEFA Champions League · Real Madrid vs Bayern Munich',
      category: 'Football',
      yesOdds: DEFAULT_YES_ODDS,
      noOdds: DEFAULT_NO_ODDS,
      minBet: MIN_BET_LIMIT,
      maxBet: MAX_BET_LIMIT,
      closingTime: new Date(now + 36 * 3600 * 1000).toISOString(),
      status: 'open',
      outcome: null,
      totalYesVolume: 0,
      totalNoVolume: 0,
      totalParticipants: 0,
      iconName: 'flame',
      description: 'Official 90 minutes + injury time result.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'seedInitialFirestore');
    }
  }

  // Ensure Movies & extra Cricket markets exist if none for Movies exist yet
  let moviesSnap;
  try {
    moviesSnap = await getDocs(query(collection(db, 'predictions'), where('category', '==', 'Movies'), limit(1)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'predictions');
  }

  if (moviesSnap.empty) {
    const extraBatch = writeBatch(db);

    extraBatch.set(doc(db, 'predictions', 'pred_cricket_2'), {
      id: 'pred_cricket_2',
      title: 'Will the Mumbai vs Chennai T20 clash cross 360+ total match runs?',
      subtitle: 'T20 Premier League · Wankhede Stadium',
      category: 'Cricket',
      yesOdds: DEFAULT_YES_ODDS,
      noOdds: DEFAULT_NO_ODDS,
      minBet: MIN_BET_LIMIT,
      maxBet: MAX_BET_LIMIT,
      closingTime: new Date(now + 18 * 3600 * 1000).toISOString(),
      status: 'open',
      outcome: null,
      totalYesVolume: 0,
      totalNoVolume: 0,
      totalParticipants: 0,
      iconName: 'trophy',
      description: 'Combined first and second innings runs across both teams.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    extraBatch.set(doc(db, 'predictions', 'pred_movie_1'), {
      id: 'pred_movie_1',
      title: "Will this week's Pan-India blockbuster cross ₹100 Cr Nett in 3 days?",
      subtitle: 'Opening Weekend Box Office · India Theatrical',
      category: 'Movies',
      yesOdds: DEFAULT_YES_ODDS,
      noOdds: DEFAULT_NO_ODDS,
      minBet: MIN_BET_LIMIT,
      maxBet: MAX_BET_LIMIT,
      closingTime: new Date(now + 48 * 3600 * 1000).toISOString(),
      status: 'open',
      outcome: null,
      totalYesVolume: 0,
      totalNoVolume: 0,
      totalParticipants: 0,
      iconName: 'film',
      description: 'Settled using official weekend India theatrical nett box-office trade figures.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    extraBatch.set(doc(db, 'predictions', 'pred_movie_2'), {
      id: 'pred_movie_2',
      title: "Will Friday's big cinema sequel hold an 8.0+ IMDb score after 48 hours?",
      subtitle: 'Cinema & Audience Verdict · Multiplex Release',
      category: 'Movies',
      yesOdds: DEFAULT_YES_ODDS,
      noOdds: DEFAULT_NO_ODDS,
      minBet: MIN_BET_LIMIT,
      maxBet: MAX_BET_LIMIT,
      closingTime: new Date(now + 42 * 3600 * 1000).toISOString(),
      status: 'open',
      outcome: null,
      totalYesVolume: 0,
      totalNoVolume: 0,
      totalParticipants: 0,
      iconName: 'film',
      description: 'Resolves to YES if IMDb rating is 8.0 or above 48 hours post-release.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    try {
      await extraBatch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'seedMovieAndCricketMarkets');
    }
  }

  // Upgrade any existing Firestore prediction documents with legacy limits to 500–100,000
  // (preserve admin-edited YES/NO odds on all markets)
  try {
    const allPredsSnap = await getDocs(collection(db, 'predictions'));
    const toUpgrade = allPredsSnap.docs.filter(d => {
      const data = d.data();
      const rawMin = Number(data.minBet ?? 0);
      const rawMax = Number(data.maxBet ?? 0);
      return rawMin < MIN_BET_LIMIT || rawMax <= 10000 || rawMax > MAX_BET_LIMIT;
    });
    for (let i = 0; i < toUpgrade.length; i += 400) {
      const upgradeBatch = writeBatch(db);
      const chunk = toUpgrade.slice(i, i + 400);
      chunk.forEach(d => {
        upgradeBatch.update(d.ref, {
          minBet: MIN_BET_LIMIT,
          maxBet: MAX_BET_LIMIT,
          updatedAt: serverTimestamp()
        });
      });
      await upgradeBatch.commit();
    }
  } catch (err) {
    console.warn('Skipping legacy prediction limit normalization:', err);
  }
}

export async function signInAdminWithGoogle(): Promise<{ success: boolean; error?: string; admin?: User }> {
  try {
    const cred = await signInWithPopup(auth, googleProvider);
    const isAdmin = await checkIsFirebaseAdmin(cred.user);
    if (!isAdmin) {
      await signOut(auth);
      return {
        success: false,
        error: `Access denied for ${cred.user.email || 'this account'}. Sign in with ${BOOTSTRAPPED_ADMIN_EMAIL} for Admin access.`
      };
    }
    await seedInitialFirestoreIfNeeded();
    return {
      success: true,
      admin: {
        id: 'usr_admin',
        username: cred.user.email?.split('@')[0] || 'admin',
        passwordHash: '',
        fullName: cred.user.displayName || 'System Administrator',
        email: cred.user.email || BOOTSTRAPPED_ADMIN_EMAIL,
        coins: 999999,
        status: 'active',
        createdAt: new Date().toISOString()
      }
    };
  } catch (err) {
    return { success: false, error: formatAuthError(err) };
  }
}

export function hasAdminPinCodeLinked(authUser?: FirebaseAuthUser | null): boolean {
  const u = authUser ?? auth.currentUser;
  if (!u) return false;
  return u.providerData.some(p => p.providerId === 'password');
}

export async function signInAdminWithPinCode(
  pinInput: string
): Promise<{ success: boolean; error?: string; admin?: User }> {
  const cleanPin = (pinInput || '').replace(/\D/g, '');
  if (!/^\d{6}$/.test(cleanPin)) {
    return { success: false, error: 'Please enter a valid 6-digit numeric code' };
  }

  try {
    const cred = await signInWithEmailAndPassword(auth, BOOTSTRAPPED_ADMIN_EMAIL, cleanPin);
    const isAdmin = await checkIsFirebaseAdmin(cred.user);
    if (!isAdmin) {
      await signOut(auth);
      return {
        success: false,
        error: 'Access denied. Verified administrator account required.'
      };
    }

    await seedInitialFirestoreIfNeeded();
    return {
      success: true,
      admin: {
        id: 'usr_admin',
        username: cred.user.email?.split('@')[0] || 'admin',
        passwordHash: '',
        fullName: cred.user.displayName || 'System Administrator',
        email: cred.user.email || BOOTSTRAPPED_ADMIN_EMAIL,
        coins: 999999,
        status: 'active',
        createdAt: new Date().toISOString()
      }
    };
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/too-many-requests') {
      return {
        success: false,
        error: 'Too many failed code attempts. Please wait a minute and try again.'
      };
    }
    if (
      code === 'auth/invalid-credential' ||
      code === 'auth/wrong-password' ||
      code === 'auth/user-not-found'
    ) {
      return {
        success: false,
        error: 'Incorrect 6-digit code, or no 6-digit code has been set yet.'
      };
    }
    return { success: false, error: formatAuthError(err) };
  }
}

export async function fsSetAdminPinCode(params: {
  newPin: string;
  currentPin?: string;
}): Promise<{ success: boolean; error?: string }> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.email) {
    return { success: false, error: 'Administrator sign-in required' };
  }
  const isAdmin = await checkIsFirebaseAdmin(currentUser);
  if (!isAdmin) {
    return { success: false, error: 'Only verified administrators can set the 6-digit login code' };
  }

  const cleanNewPin = (params.newPin || '').replace(/\D/g, '');
  const cleanCurrentPin = (params.currentPin || '').replace(/\D/g, '');

  if (!/^\d{6}$/.test(cleanNewPin)) {
    return { success: false, error: 'Enter exactly 6 digits (0-9) for your Admin code' };
  }

  const alreadyLinked = hasAdminPinCodeLinked(currentUser);
  const hasGoogleLinked = currentUser.providerData.some(p => p.providerId === 'google.com');

  try {
    if (!alreadyLinked) {
      const emailCred = EmailAuthProvider.credential(currentUser.email, cleanNewPin);
      try {
        await linkWithCredential(currentUser, emailCred);
      } catch (linkErr) {
        const code = (linkErr as { code?: string })?.code || '';
        if (code === 'auth/requires-recent-login' && hasGoogleLinked) {
          await reauthenticateWithPopup(currentUser, googleProvider);
          await linkWithCredential(currentUser, emailCred);
        } else if (
          code === 'auth/provider-already-linked' ||
          code === 'auth/credential-already-in-use' ||
          code === 'auth/email-already-in-use'
        ) {
          try {
            await updatePassword(currentUser, cleanNewPin);
          } catch (updErr) {
            if ((updErr as { code?: string })?.code === 'auth/requires-recent-login' && hasGoogleLinked) {
              await reauthenticateWithPopup(currentUser, googleProvider);
              await updatePassword(currentUser, cleanNewPin);
            } else {
              throw updErr;
            }
          }
        } else {
          throw linkErr;
        }
      }
    } else {
      if (cleanCurrentPin) {
        if (!/^\d{6}$/.test(cleanCurrentPin)) {
          return { success: false, error: 'Current code must be 6 digits' };
        }
        const currentCred = EmailAuthProvider.credential(currentUser.email, cleanCurrentPin);
        await reauthenticateWithCredential(currentUser, currentCred);
      } else if (!hasGoogleLinked) {
        return { success: false, error: 'Enter your current 6-digit code to change it' };
      }

      try {
        await updatePassword(currentUser, cleanNewPin);
      } catch (updErr) {
        if ((updErr as { code?: string })?.code === 'auth/requires-recent-login' && hasGoogleLinked) {
          await reauthenticateWithPopup(currentUser, googleProvider);
          await updatePassword(currentUser, cleanNewPin);
        } else {
          throw updErr;
        }
      }
    }

    await currentUser.reload();
    return { success: true };
  } catch (err) {
    return { success: false, error: formatAuthError(err) };
  }
}

export async function fsRemoveAdminPinCode(): Promise<{ success: boolean; error?: string }> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return { success: false, error: 'Administrator sign-in required' };
  }
  const isAdmin = await checkIsFirebaseAdmin(currentUser);
  if (!isAdmin) {
    return { success: false, error: 'Only verified administrators can remove the 6-digit code' };
  }
  const hasGoogleLinked = currentUser.providerData.some(p => p.providerId === 'google.com');
  if (!hasGoogleLinked) {
    return { success: false, error: 'Sign in with Google first before removing your 6-digit code' };
  }
  if (!hasAdminPinCodeLinked(currentUser)) {
    return { success: true };
  }

  try {
    await unlink(currentUser, 'password');
    await currentUser.reload();
    return { success: true };
  } catch (err) {
    return { success: false, error: formatAuthError(err) };
  }
}

export async function signInUserWithCredentials(
  identifierInput: string,
  passwordInput: string
): Promise<{ success: boolean; error?: string; userId?: string }> {
  const rawIdentifier = (identifierInput || '').trim();
  const cleanPassword = (passwordInput || '').trim();

  if (cleanPassword.length < 4) {
    return { success: false, error: 'Invalid username/mobile number or password' };
  }

  let resolvedUsername = normalizeUsername(rawIdentifier);

  if (looksLikePhoneInput(rawIdentifier)) {
    const e164 = normalizePhoneToE164(rawIdentifier, '+91');
    if (!e164) {
      return { success: false, error: 'Enter a valid mobile number (e.g. +919876543210) or username' };
    }
    try {
      const phoneHash = await hashPhoneE164(e164);
      const phoneSnap = await getDoc(doc(db, 'phone_accounts', phoneHash));
      if (!phoneSnap.exists()) {
        return { success: false, error: 'No account found with this mobile number. Create an account first.' };
      }
      resolvedUsername = String(phoneSnap.data().username || '').trim();
    } catch (err) {
      return { success: false, error: formatAuthError(err) };
    }
  }

  if (resolvedUsername.length < 2 || !/^[a-zA-Z0-9_-]+$/.test(resolvedUsername)) {
    return { success: false, error: 'Invalid username/mobile number or password' };
  }

  try {
    const internalEmail = usernameToInternalEmail(resolvedUsername);
    const derivedPassword = deriveFirebasePassword(cleanPassword);
    const cred = await signInWithEmailAndPassword(auth, internalEmail, derivedPassword);
    const authUid = cred.user.uid;

    const usersQ = query(collection(db, 'users'), where('ownerUid', '==', authUid), limit(1));
    let usersSnap;
    try {
      usersSnap = await getDocs(usersQ);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'users');
    }

    if (usersSnap.empty) {
      await signOut(auth);
      return { success: false, error: 'Account profile not found. Please contact administrator.' };
    }

    const existingDoc = usersSnap.docs[0];
    if (existingDoc.data().status === 'suspended') {
      await signOut(auth);
      return { success: false, error: 'This account has been suspended by the administrator' };
    }

    try {
      await updateDoc(existingDoc.ref, {
        lastLogin: new Date().toISOString(),
        updatedAt: serverTimestamp()
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${existingDoc.id}`);
    }

    return { success: true, userId: existingDoc.id };
  } catch (err) {
    return { success: false, error: formatAuthError(err) };
  }
}

export async function registerUserFreeWithPhoneAndPassword(params: {
  fullName: string;
  username: string;
  phone: string;
  countryCode?: string;
  password: string;
}): Promise<{ success: boolean; error?: string; userId?: string; username?: string }> {
  const cleanFullName = params.fullName.trim();
  const cleanUsername = normalizeUsername(params.username);
  const cleanPassword = params.password.trim();
  const e164Phone = normalizePhoneToE164(params.phone, params.countryCode || '+91');

  if (!cleanFullName || cleanFullName.length < 2) {
    return { success: false, error: 'Please enter your full name (min 2 characters)' };
  }
  if (cleanUsername.length < 2 || cleanUsername.length > 64 || !/^[a-zA-Z0-9_-]+$/.test(cleanUsername)) {
    return {
      success: false,
      error: 'Username must be 2–64 characters and contain only letters, numbers, _ or -'
    };
  }
  if (!e164Phone) {
    return { success: false, error: 'Please enter a valid mobile number' };
  }
  if (cleanPassword.length < 4 || cleanPassword.length > 64) {
    return { success: false, error: 'Password must be between 4 and 64 characters' };
  }

  const usernameKey = sanitizeId(cleanUsername.toLowerCase());
  const phoneHash = await hashPhoneE164(e164Phone);

  try {
    const usernameSnap = await getDoc(doc(db, 'usernames', usernameKey));
    if (usernameSnap.exists()) {
      return { success: false, error: 'Username is already taken. Please choose another username.' };
    }
    const phoneSnap = await getDoc(doc(db, 'phone_accounts', phoneHash));
    if (phoneSnap.exists()) {
      return {
        success: false,
        error: 'This mobile number is already registered. Please Sign In with your mobile number & password.'
      };
    }

    const cred = await createUserWithEmailAndPassword(
      auth,
      usernameToInternalEmail(cleanUsername),
      deriveFirebasePassword(cleanPassword)
    );
    const authUser = cred.user;
    const userId = `usr_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

    const batch = writeBatch(db);
    batch.set(doc(db, 'users', userId), {
      id: userId,
      username: cleanUsername,
      fullName: cleanFullName.slice(0, 100),
      coins: 0,
      status: 'active',
      ownerUid: authUser.uid,
      notes: 'Self-registered (Free Mobile + Password)',
      lastLogin: new Date().toISOString(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    batch.set(doc(db, 'users', userId, 'private', 'info'), {
      ownerUid: authUser.uid,
      email: '',
      phone: e164Phone.slice(0, 40),
      updatedAt: serverTimestamp()
    });

    batch.set(doc(db, 'account_claims', usernameKey), {
      userId,
      username: cleanUsername,
      accessCode: cleanPassword.slice(0, 64),
      claimedByUid: authUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    batch.set(doc(db, 'usernames', usernameKey), {
      id: usernameKey,
      username: cleanUsername,
      userId,
      ownerUid: authUser.uid,
      createdAt: serverTimestamp()
    });

    batch.set(doc(db, 'phone_accounts', phoneHash), {
      id: phoneHash,
      userId,
      username: cleanUsername,
      ownerUid: authUser.uid,
      authMethod: 'free_signup',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    try {
      await batch.commit();
      return { success: true, userId, username: cleanUsername };
    } catch (batchErr) {
      await deleteFirebaseAuthUser(authUser).catch(() => {});
      await signOut(auth).catch(() => {});
      throw batchErr;
    }
  } catch (err) {
    return { success: false, error: formatAuthError(err) };
  }
}

export async function sendPhoneOtpForRegistration(params: {
  fullName: string;
  username: string;
  phone: string;
  countryCode?: string;
  recaptchaContainerId?: string;
}): Promise<{
  success: boolean;
  error?: string;
  confirmationResult?: ConfirmationResult;
  e164Phone?: string;
  normalizedUsername?: string;
}> {
  const cleanFullName = params.fullName.trim();
  const cleanUsername = normalizeUsername(params.username);
  const e164Phone = normalizePhoneToE164(params.phone, params.countryCode || '+91');

  if (!cleanFullName || cleanFullName.length < 2) {
    return { success: false, error: 'Please enter your full name (min 2 characters)' };
  }
  if (cleanUsername.length < 2 || cleanUsername.length > 64 || !/^[a-zA-Z0-9_-]+$/.test(cleanUsername)) {
    return {
      success: false,
      error: 'Username must be 2–64 characters and contain only letters, numbers, _ or -'
    };
  }
  if (!e164Phone) {
    return { success: false, error: 'Please enter a valid 10-digit mobile number' };
  }

  const usernameKey = sanitizeId(cleanUsername.toLowerCase());
  try {
    const usernameSnap = await getDoc(doc(db, 'usernames', usernameKey));
    if (usernameSnap.exists()) {
      return { success: false, error: 'Username is already taken. Please choose another username.' };
    }

    const phoneHash = await hashPhoneE164(e164Phone);
    const phoneSnap = await getDoc(doc(db, 'phone_accounts', phoneHash));
    if (phoneSnap.exists()) {
      return {
        success: false,
        error: 'This mobile number is already registered. Use Sign In or Reset / Make Password via OTP.'
      };
    }

    const containerId = params.recaptchaContainerId || 'firebase-recaptcha-container';
    const confirmationResult = await runWithPhoneRecaptcha(containerId, verifier =>
      signInWithPhoneNumber(auth, e164Phone, verifier)
    );
    clearPhoneRecaptchaVerifier(containerId);
    return {
      success: true,
      confirmationResult,
      e164Phone,
      normalizedUsername: cleanUsername
    };
  } catch (err) {
    clearPhoneRecaptchaVerifier(params.recaptchaContainerId || 'firebase-recaptcha-container');
    return { success: false, error: formatAuthError(err) };
  }
}

export async function completePhoneOtpRegistration(params: {
  confirmationResult: ConfirmationResult;
  otpCode: string;
  fullName: string;
  username: string;
  password: string;
  e164Phone: string;
}): Promise<{ success: boolean; error?: string; userId?: string; username?: string }> {
  const cleanOtp = params.otpCode.trim().replace(/\s+/g, '');
  const cleanFullName = params.fullName.trim();
  const cleanUsername = normalizeUsername(params.username);
  const cleanPassword = params.password.trim();

  if (!/^\d{6}$/.test(cleanOtp)) {
    return { success: false, error: 'Please enter the 6-digit OTP code sent to your mobile' };
  }
  if (cleanPassword.length < 4 || cleanPassword.length > 64) {
    return { success: false, error: 'Password must be between 4 and 64 characters' };
  }
  if (cleanUsername.length < 2 || !/^[a-zA-Z0-9_-]+$/.test(cleanUsername)) {
    return { success: false, error: 'Invalid username format' };
  }

  try {
    const cred = await params.confirmationResult.confirm(cleanOtp);
    const authUser = cred.user;
    const verifiedPhone = authUser.phoneNumber || params.e164Phone;
    const phoneHash = await hashPhoneE164(verifiedPhone);
    const usernameKey = sanitizeId(cleanUsername.toLowerCase());

    // Check if this phone Auth UID already owns an existing player account
    const existingUsersSnap = await getDocs(query(collection(db, 'users'), where('ownerUid', '==', authUser.uid), limit(1)));
    if (!existingUsersSnap.empty) {
      const existingDoc = existingUsersSnap.docs[0];
      const existingData = existingDoc.data();
      const existingUsername = String(existingData.username || cleanUsername);
      const existingClaimKey = sanitizeId(existingUsername.toLowerCase());

      // Ensure phone_accounts lookup exists and update password to the newly requested one
      const hasPw = authUser.providerData.some(p => p.providerId === 'password');
      if (hasPw) {
        await updatePassword(authUser, deriveFirebasePassword(cleanPassword));
      } else {
        await linkWithCredential(
          authUser,
          EmailAuthProvider.credential(usernameToInternalEmail(existingUsername), deriveFirebasePassword(cleanPassword))
        );
      }

      const healBatch = writeBatch(db);
      healBatch.set(
        doc(db, 'phone_accounts', phoneHash),
        {
          id: phoneHash,
          userId: existingDoc.id,
          username: existingUsername,
          ownerUid: authUser.uid,
          authMethod: 'phone_otp',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );
      healBatch.update(doc(db, 'users', existingDoc.id), {
        lastLogin: new Date().toISOString(),
        updatedAt: serverTimestamp()
      });
      await healBatch.commit();

      await updateDoc(doc(db, 'account_claims', existingClaimKey), {
        accessCode: cleanPassword.slice(0, 64),
        updatedAt: serverTimestamp()
      }).catch(() => {});

      return { success: true, userId: existingDoc.id, username: existingUsername };
    }

    // Link username/password credential onto the newly verified Phone Auth user
    const emailCred = EmailAuthProvider.credential(
      usernameToInternalEmail(cleanUsername),
      deriveFirebasePassword(cleanPassword)
    );
    try {
      await linkWithCredential(authUser, emailCred);
    } catch (linkErr) {
      const code = (linkErr as { code?: string })?.code || '';
      if (code === 'auth/provider-already-linked') {
        await updatePassword(authUser, deriveFirebasePassword(cleanPassword));
      } else if (code === 'auth/email-already-in-use') {
        await signOut(auth).catch(() => {});
        return { success: false, error: 'Username is already taken. Please choose another username.' };
      } else {
        throw linkErr;
      }
    }

    const userId = `usr_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const batch = writeBatch(db);

    batch.set(doc(db, 'users', userId), {
      id: userId,
      username: cleanUsername,
      fullName: cleanFullName.slice(0, 100),
      coins: 0,
      status: 'active',
      ownerUid: authUser.uid,
      notes: 'Self-registered via Mobile OTP',
      lastLogin: new Date().toISOString(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    batch.set(doc(db, 'users', userId, 'private', 'info'), {
      ownerUid: authUser.uid,
      email: '',
      phone: verifiedPhone.slice(0, 40),
      updatedAt: serverTimestamp()
    });

    batch.set(doc(db, 'account_claims', usernameKey), {
      userId,
      username: cleanUsername,
      accessCode: cleanPassword.slice(0, 64),
      claimedByUid: authUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    batch.set(doc(db, 'usernames', usernameKey), {
      id: usernameKey,
      username: cleanUsername,
      userId,
      ownerUid: authUser.uid,
      createdAt: serverTimestamp()
    });

    batch.set(doc(db, 'phone_accounts', phoneHash), {
      id: phoneHash,
      userId,
      username: cleanUsername,
      ownerUid: authUser.uid,
      authMethod: 'phone_otp',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    await batch.commit();
    return { success: true, userId, username: cleanUsername };
  } catch (err) {
    return { success: false, error: formatAuthError(err) };
  }
}

export async function sendPhoneOtpForPasswordReset(params: {
  phone: string;
  countryCode?: string;
  recaptchaContainerId?: string;
}): Promise<{
  success: boolean;
  error?: string;
  confirmationResult?: ConfirmationResult;
  e164Phone?: string;
  username?: string;
}> {
  const e164Phone = normalizePhoneToE164(params.phone, params.countryCode || '+91');
  if (!e164Phone) {
    return { success: false, error: 'Please enter a valid mobile number' };
  }

  try {
    const phoneHash = await hashPhoneE164(e164Phone);
    const phoneSnap = await getDoc(doc(db, 'phone_accounts', phoneHash));
    if (!phoneSnap.exists()) {
      return {
        success: false,
        error: 'No account found with this mobile number. Please Create Account first or chat with Admin.'
      };
    }

    const phoneData = phoneSnap.data();
    if (phoneData.authMethod === 'admin_email' || phoneData.authMethod === 'free_signup') {
      return {
        success: false,
        error: `Account @${String(
          phoneData.username || 'player'
        )} was created without SMS OTP. Sign in with your mobile number & password (you can change password in Profile → Security or chat with Admin for a free reset).`
      };
    }

    const containerId = params.recaptchaContainerId || 'firebase-recaptcha-container';
    const confirmationResult = await runWithPhoneRecaptcha(containerId, verifier =>
      signInWithPhoneNumber(auth, e164Phone, verifier)
    );
    clearPhoneRecaptchaVerifier(containerId);
    return {
      success: true,
      confirmationResult,
      e164Phone,
      username: String(phoneData.username || '')
    };
  } catch (err) {
    clearPhoneRecaptchaVerifier(params.recaptchaContainerId || 'firebase-recaptcha-container');
    return { success: false, error: formatAuthError(err) };
  }
}

export async function completePhoneOtpPasswordReset(params: {
  confirmationResult: ConfirmationResult;
  otpCode: string;
  newPassword: string;
  e164Phone: string;
}): Promise<{ success: boolean; error?: string; userId?: string; username?: string }> {
  const cleanOtp = params.otpCode.trim().replace(/\s+/g, '');
  const cleanPassword = params.newPassword.trim();

  if (!/^\d{6}$/.test(cleanOtp)) {
    return { success: false, error: 'Please enter the 6-digit OTP code sent to your mobile' };
  }
  if (cleanPassword.length < 4 || cleanPassword.length > 64) {
    return { success: false, error: 'Password must be between 4 and 64 characters' };
  }

  try {
    const cred = await params.confirmationResult.confirm(cleanOtp);
    const authUser = cred.user;
    const verifiedPhone = authUser.phoneNumber || params.e164Phone;
    const phoneHash = await hashPhoneE164(verifiedPhone);

    const phoneRef = doc(db, 'phone_accounts', phoneHash);
    const phoneSnap = await getDoc(phoneRef);

    let resolvedUserId = '';
    let resolvedUsername = '';

    if (phoneSnap.exists()) {
      const pData = phoneSnap.data();
      if (pData.ownerUid && pData.ownerUid !== authUser.uid) {
        await signOut(auth).catch(() => {});
        return {
          success: false,
          error: `This mobile number is linked to an Admin-issued account (@${String(
            pData.username || 'player'
          )}). Sign in with your Admin password and link Mobile OTP in Profile → Security, or chat with Admin.`
        };
      }
      resolvedUserId = String(pData.userId || '');
      resolvedUsername = String(pData.username || '');
    }

    if (!resolvedUserId) {
      const usersSnap = await getDocs(query(collection(db, 'users'), where('ownerUid', '==', authUser.uid), limit(1)));
      if (usersSnap.empty) {
        await signOut(auth).catch(() => {});
        return {
          success: false,
          error: 'No player profile is linked to this mobile number yet. Please use Create Account.'
        };
      }
      resolvedUserId = usersSnap.docs[0].id;
      resolvedUsername = String(usersSnap.docs[0].data().username || '');
    }

    const userDocSnap = await getDoc(doc(db, 'users', resolvedUserId));
    if (userDocSnap.exists() && userDocSnap.data().status === 'suspended') {
      await signOut(auth).catch(() => {});
      return { success: false, error: 'This account has been suspended by the administrator' };
    }

    const hasPasswordProvider = authUser.providerData.some(p => p.providerId === 'password');
    if (hasPasswordProvider) {
      await updatePassword(authUser, deriveFirebasePassword(cleanPassword));
    } else {
      await linkWithCredential(
        authUser,
        EmailAuthProvider.credential(usernameToInternalEmail(resolvedUsername), deriveFirebasePassword(cleanPassword))
      );
    }

    const usernameKey = sanitizeId(resolvedUsername.toLowerCase());
    const claimRef = doc(db, 'account_claims', usernameKey);
    const claimSnap = await getDoc(claimRef);
    if (claimSnap.exists()) {
      await updateDoc(claimRef, {
        accessCode: cleanPassword.slice(0, 64),
        updatedAt: serverTimestamp()
      });
    } else {
      await setDoc(claimRef, {
        userId: resolvedUserId,
        username: resolvedUsername,
        accessCode: cleanPassword.slice(0, 64),
        claimedByUid: authUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }

    await updateDoc(doc(db, 'users', resolvedUserId), {
      lastLogin: new Date().toISOString(),
      updatedAt: serverTimestamp()
    });

    if (phoneSnap.exists()) {
      await updateDoc(phoneRef, {
        authMethod: 'phone_otp',
        updatedAt: serverTimestamp()
      }).catch(() => {});
    }

    return { success: true, userId: resolvedUserId, username: resolvedUsername };
  } catch (err) {
    return { success: false, error: formatAuthError(err) };
  }
}

export async function sendPhoneOtpForLoggedInUser(params: {
  user: User;
  phone: string;
  countryCode?: string;
  recaptchaContainerId?: string;
}): Promise<{
  success: boolean;
  error?: string;
  confirmationResult?: ConfirmationResult;
  e164Phone?: string;
}> {
  const currentAuthUser = auth.currentUser;
  if (!currentAuthUser) {
    return { success: false, error: 'Not signed in' };
  }
  const e164Phone = normalizePhoneToE164(params.phone, params.countryCode || '+91');
  if (!e164Phone) {
    return { success: false, error: 'Please enter a valid mobile number' };
  }

  try {
    const phoneHash = await hashPhoneE164(e164Phone);
    const phoneSnap = await getDoc(doc(db, 'phone_accounts', phoneHash));
    if (phoneSnap.exists() && phoneSnap.data().userId !== params.user.id) {
      return { success: false, error: 'This mobile number is already linked to another player account.' };
    }

    if (currentAuthUser.phoneNumber && currentAuthUser.phoneNumber !== e164Phone) {
      return {
        success: false,
        error: `This account is verified with ${currentAuthUser.phoneNumber}. Enter that mobile number to verify OTP.`
      };
    }

    const containerId = params.recaptchaContainerId || 'profile-recaptcha-container';
    const confirmationResult = await runWithPhoneRecaptcha(containerId, verifier =>
      currentAuthUser.phoneNumber
        ? reauthenticateWithPhoneNumber(currentAuthUser, e164Phone, verifier)
        : linkWithPhoneNumber(currentAuthUser, e164Phone, verifier)
    );
    clearPhoneRecaptchaVerifier(containerId);

    return {
      success: true,
      confirmationResult,
      e164Phone
    };
  } catch (err) {
    clearPhoneRecaptchaVerifier(params.recaptchaContainerId || 'profile-recaptcha-container');
    return { success: false, error: formatAuthError(err) };
  }
}

export async function completePhoneOtpForLoggedInUser(params: {
  user: User;
  confirmationResult: ConfirmationResult;
  otpCode: string;
  newPassword: string;
  e164Phone: string;
}): Promise<{ success: boolean; error?: string }> {
  const currentAuthUser = auth.currentUser;
  if (!currentAuthUser) return { success: false, error: 'Not signed in' };

  const cleanOtp = params.otpCode.trim().replace(/\s+/g, '');
  const cleanNewPass = params.newPassword.trim();

  if (!/^\d{6}$/.test(cleanOtp)) {
    return { success: false, error: 'Please enter the 6-digit OTP code' };
  }
  if (cleanNewPass.length < 4 || cleanNewPass.length > 64) {
    return { success: false, error: 'Password must be between 4 and 64 characters' };
  }

  try {
    const cred = await params.confirmationResult.confirm(cleanOtp);
    const authUser = cred.user;
    const verifiedPhone = authUser.phoneNumber || params.e164Phone;
    const phoneHash = await hashPhoneE164(verifiedPhone);

    const hasPasswordProvider = authUser.providerData.some(p => p.providerId === 'password');
    if (hasPasswordProvider) {
      await updatePassword(authUser, deriveFirebasePassword(cleanNewPass));
    } else {
      await linkWithCredential(
        authUser,
        EmailAuthProvider.credential(usernameToInternalEmail(params.user.username), deriveFirebasePassword(cleanNewPass))
      );
    }

    const usernameKey = sanitizeId(params.user.username.toLowerCase());
    await updateDoc(doc(db, 'account_claims', usernameKey), {
      accessCode: cleanNewPass.slice(0, 64),
      updatedAt: serverTimestamp()
    }).catch(() => {});

    await setDoc(
      doc(db, 'users', params.user.id, 'private', 'info'),
      {
        ownerUid: authUser.uid,
        phone: verifiedPhone.slice(0, 40),
        updatedAt: serverTimestamp()
      },
      { merge: true }
    );

    const phoneRef = doc(db, 'phone_accounts', phoneHash);
    const phoneSnap = await getDoc(phoneRef);
    if (phoneSnap.exists()) {
      await updateDoc(phoneRef, {
        ownerUid: authUser.uid,
        authMethod: 'phone_otp',
        updatedAt: serverTimestamp()
      });
    } else {
      await setDoc(phoneRef, {
        id: phoneHash,
        userId: params.user.id,
        username: params.user.username,
        ownerUid: authUser.uid,
        authMethod: 'phone_otp',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }

    return { success: true };
  } catch (err) {
    return { success: false, error: formatAuthError(err) };
  }
}

export async function fsGetOwnPrivatePhone(userId: string): Promise<string> {
  if (auth.currentUser?.phoneNumber) return auth.currentUser.phoneNumber;
  try {
    const snap = await getDoc(doc(db, 'users', userId, 'private', 'info'));
    if (snap.exists() && snap.data().phone) {
      return String(snap.data().phone);
    }
  } catch {
    // Ignore if unavailable
  }
  return '';
}

export async function logoutFirebase(): Promise<void> {
  await signOut(auth);
}

// --- Real-time Subscriptions ---

export function subscribePublicData(handlers: {
  onPredictions: (preds: Prediction[]) => void;
  onWhatsAppSupport: (cfg: WhatsAppSupportConfig) => void;
}): Unsubscribe {
  const unsubPreds = onSnapshot(
    collection(db, 'predictions'),
    snap => {
      const list = snap.docs
        .map(d => mapPredictionDoc(d.id, d.data()))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      handlers.onPredictions(list);
    },
    error => {
      handleFirestoreError(error, OperationType.LIST, 'predictions');
    }
  );

  const unsubWa = onSnapshot(
    doc(db, 'settings', 'whatsappSupport'),
    snap => {
      if (snap.exists()) {
        const d = snap.data();
        handlers.onWhatsAppSupport({
          enabled: Boolean(d.enabled),
          phoneNumber: String(d.phoneNumber || ''),
          buttonLabel: String(d.buttonLabel || 'WhatsApp Support'),
          defaultMessage: String(d.defaultMessage || 'Hello Admin, I need assistance with my ApexPredict account.'),
          updatedAt: toIso(d.updatedAt)
        });
      }
    },
    error => {
      handleFirestoreError(error, OperationType.GET, 'settings/whatsappSupport');
    }
  );

  return () => {
    unsubPreds();
    unsubWa();
  };
}

export function subscribeUserPortalData(
  authUid: string,
  userId: string,
  handlers: {
    onUser: (user: User | null) => void;
    onBets: (bets: Bet[]) => void;
    onParlayBets?: (parlays: ParlayBet[]) => void;
    onTransactions: (txs: Transaction[]) => void;
    onDeposits: (deps: DepositRequest[]) => void;
    onWithdrawals: (wdrs: WithdrawalRequest[]) => void;
    onPaymentGateway: (cfg: PaymentGatewayConfig) => void;
    onError?: (message: string) => void;
  }
): Unsubscribe {
  const unsubs: Unsubscribe[] = [];
  const reportListenerError = (error: unknown, operationType: OperationType, path: string) => {
    try {
      handleFirestoreError(error, operationType, path);
    } catch (wrapped) {
      const msg = error instanceof Error ? error.message : String(wrapped);
      handlers.onError?.(msg);
    }
  };

  unsubs.push(
    onSnapshot(
      doc(db, 'users', userId),
      snap => {
        if (!snap.exists()) {
          handlers.onUser(null);
          return;
        }
        handlers.onUser(mapUserDoc(snap.id, snap.data()));
      },
      error => reportListenerError(error, OperationType.GET, `users/${userId}`)
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'bets'), where('ownerUid', '==', authUid)),
      snap => {
        handlers.onBets(
          snap.docs
            .map(d => mapBetDoc(d.id, d.data()))
            .filter(b => b.userId === userId)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        );
      },
      error => reportListenerError(error, OperationType.LIST, 'bets')
    )
  );

  if (handlers.onParlayBets) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'parlay_bets'), where('ownerUid', '==', authUid)),
        snap => {
          handlers.onParlayBets?.(
            snap.docs
              .map(d => mapParlayBetDoc(d.id, d.data()))
              .filter(p => p.userId === userId)
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          );
        },
        error => reportListenerError(error, OperationType.LIST, 'parlay_bets')
      )
    );
  }

  unsubs.push(
    onSnapshot(
      query(collection(db, 'transactions'), where('ownerUid', '==', authUid)),
      snap => {
        handlers.onTransactions(
          snap.docs
            .map(d => mapTransactionDoc(d.id, d.data()))
            .filter(t => t.userId === userId)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        );
      },
      error => reportListenerError(error, OperationType.LIST, 'transactions')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'deposits'), where('ownerUid', '==', authUid)),
      snap => {
        handlers.onDeposits(
          snap.docs
            .map(d => mapDepositDoc(d.id, d.data()))
            .filter(d => d.userId === userId)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        );
      },
      error => reportListenerError(error, OperationType.LIST, 'deposits')
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'withdrawals'), where('ownerUid', '==', authUid)),
      snap => {
        handlers.onWithdrawals(
          snap.docs
            .map(d => mapWithdrawalDoc(d.id, d.data()))
            .filter(w => w.userId === userId)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        );
      },
      error => reportListenerError(error, OperationType.LIST, 'withdrawals')
    )
  );

  unsubs.push(
    onSnapshot(
      doc(db, 'settings', 'paymentGateway'),
      snap => {
        if (snap.exists()) {
          const d = snap.data();
          handlers.onPaymentGateway({
            title: String(d.title || 'Official Admin Payment Gateway'),
            instructions: String(d.instructions || ''),
            channels: Array.isArray(d.channels) ? d.channels : [],
            qrCodeImageUrl: d.qrCodeImageUrl ? String(d.qrCodeImageUrl) : null,
            updatedAt: toIso(d.updatedAt)
          });
        }
      },
      error => reportListenerError(error, OperationType.GET, 'settings/paymentGateway')
    )
  );

  return () => {
    unsubs.forEach(u => u());
  };
}

export function subscribeAdminPortalData(handlers: {
  onUsers: (users: User[]) => void;
  onBets: (bets: Bet[]) => void;
  onParlayBets?: (parlays: ParlayBet[]) => void;
  onTransactions: (txs: Transaction[]) => void;
  onDeposits: (deps: DepositRequest[]) => void;
  onWithdrawals: (wdrs: WithdrawalRequest[]) => void;
  onCoinLogs: (logs: CoinAdjustmentLog[]) => void;
  onPaymentGateway: (cfg: PaymentGatewayConfig) => void;
  onIdChats?: (chats: IdChatThread[]) => void;
  onAdminNotifications?: (cfg: AdminNotificationConfig) => void;
  onRedeemCodes?: (codes: RedeemCode[]) => void;
}): Unsubscribe {
  const unsubs: Unsubscribe[] = [];

  unsubs.push(
    onSnapshot(
      collection(db, 'users'),
      snap => {
        handlers.onUsers(
          snap.docs.map(d => mapUserDoc(d.id, d.data())).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        );
      },
      error => handleFirestoreError(error, OperationType.LIST, 'users')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'bets'),
      snap => {
        handlers.onBets(
          snap.docs.map(d => mapBetDoc(d.id, d.data())).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        );
      },
      error => handleFirestoreError(error, OperationType.LIST, 'bets')
    )
  );

  if (handlers.onParlayBets) {
    unsubs.push(
      onSnapshot(
        collection(db, 'parlay_bets'),
        snap => {
          handlers.onParlayBets?.(
            snap.docs.map(d => mapParlayBetDoc(d.id, d.data())).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          );
        },
        error => handleFirestoreError(error, OperationType.LIST, 'parlay_bets')
      )
    );
  }

  unsubs.push(
    onSnapshot(
      collection(db, 'transactions'),
      snap => {
        handlers.onTransactions(
          snap.docs.map(d => mapTransactionDoc(d.id, d.data())).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        );
      },
      error => handleFirestoreError(error, OperationType.LIST, 'transactions')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'deposits'),
      snap => {
        handlers.onDeposits(
          snap.docs.map(d => mapDepositDoc(d.id, d.data())).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        );
      },
      error => handleFirestoreError(error, OperationType.LIST, 'deposits')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'withdrawals'),
      snap => {
        handlers.onWithdrawals(
          snap.docs.map(d => mapWithdrawalDoc(d.id, d.data())).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        );
      },
      error => handleFirestoreError(error, OperationType.LIST, 'withdrawals')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'coinLogs'),
      snap => {
        handlers.onCoinLogs(
          snap.docs.map(d => mapCoinLogDoc(d.id, d.data())).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        );
      },
      error => handleFirestoreError(error, OperationType.LIST, 'coinLogs')
    )
  );

  if (handlers.onIdChats) {
    unsubs.push(
      onSnapshot(
        collection(db, 'id_chats'),
        snap => {
          handlers.onIdChats?.(
            snap.docs
              .map(d => mapIdChatDoc(d.id, d.data()))
              .filter(c => !c.hiddenByAdmin)
              .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          );
        },
        error => handleFirestoreError(error, OperationType.LIST, 'id_chats')
      )
    );
  }

  unsubs.push(
    onSnapshot(
      doc(db, 'settings', 'paymentGateway'),
      snap => {
        if (snap.exists()) {
          const d = snap.data();
          handlers.onPaymentGateway({
            title: String(d.title || 'Official Admin Payment Gateway'),
            instructions: String(d.instructions || ''),
            channels: Array.isArray(d.channels) ? d.channels : [],
            qrCodeImageUrl: d.qrCodeImageUrl ? String(d.qrCodeImageUrl) : null,
            updatedAt: toIso(d.updatedAt)
          });
        }
      },
      error => handleFirestoreError(error, OperationType.GET, 'settings/paymentGateway')
    )
  );

  if (handlers.onAdminNotifications) {
    unsubs.push(
      onSnapshot(
        doc(db, 'settings', 'adminNotifications'),
        snap => {
          if (snap.exists()) {
            const d = snap.data();
            handlers.onAdminNotifications?.({
              enabled: d.enabled !== false,
              browserEnabled: d.browserEnabled !== false,
              soundEnabled: d.soundEnabled !== false,
              ntfyEnabled: Boolean(d.ntfyEnabled),
              ntfyTopic: typeof d.ntfyTopic === 'string' ? d.ntfyTopic : '',
              telegramEnabled: Boolean(d.telegramEnabled),
              telegramChatId: typeof d.telegramChatId === 'string' ? d.telegramChatId : '',
              updatedAt: toIso(d.updatedAt)
            });
          }
        },
        error => handleFirestoreError(error, OperationType.GET, 'settings/adminNotifications')
      )
    );
  }

  if (handlers.onRedeemCodes) {
    unsubs.push(
      onSnapshot(
        collection(db, 'redeem_codes'),
        snap => {
          handlers.onRedeemCodes?.(
            snap.docs
              .map(d => mapRedeemCodeDoc(d.id, d.data()))
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          );
        },
        error => handleFirestoreError(error, OperationType.LIST, 'redeem_codes')
      )
    );
  }

  return () => {
    unsubs.forEach(u => u());
  };
}

// --- User Actions ---

export async function fsPlaceBet(
  authUid: string,
  user: User,
  prediction: Prediction,
  choice: 'YES' | 'NO',
  amount: number
): Promise<{ success: boolean; error?: string; betId?: string; lockedOdds?: number; lockedPayout?: number }> {
  if (prediction.status !== 'open') return { success: false, error: 'Betting is paused — market is not open' };
  if (isClosingTimePassed(prediction.closingTime)) {
    return { success: false, error: 'Betting is automatically paused — market closing date & time has passed' };
  }
  const effectiveMin = Math.max(MIN_BET_LIMIT, prediction.minBet);
  const effectiveMax = Math.min(MAX_BET_LIMIT, Math.max(effectiveMin, prediction.maxBet));
  if (!Number.isFinite(amount) || amount < effectiveMin || amount > effectiveMax) {
    return { success: false, error: `Amount must be between ${effectiveMin.toLocaleString()} and ${effectiveMax.toLocaleString()}` };
  }
  if (user.coins < amount) return { success: false, error: 'Insufficient coin balance' };

  // Re-verify latest live market state & closing time from Firestore before committing
  let livePred = prediction;
  try {
    const liveSnap = await getDoc(doc(db, 'predictions', prediction.id));
    if (!liveSnap.exists()) {
      return { success: false, error: 'Prediction market no longer exists' };
    }
    livePred = mapPredictionDoc(liveSnap.id, liveSnap.data());
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `predictions/${prediction.id}`);
  }

  if (livePred.status !== 'open') {
    return { success: false, error: 'Betting is currently paused or closed for this market' };
  }
  if (isClosingTimePassed(livePred.closingTime)) {
    return { success: false, error: 'Betting is automatically paused — market closing date & time has passed' };
  }
  if (amount < livePred.minBet || amount > livePred.maxBet) {
    return { success: false, error: `Amount must be between ${livePred.minBet.toLocaleString()} and ${livePred.maxBet.toLocaleString()}` };
  }

  const nextYesVol = choice === 'YES' ? livePred.totalYesVolume + amount : livePred.totalYesVolume;
  const nextNoVol = choice === 'NO' ? livePred.totalNoVolume + amount : livePred.totalNoVolume;

  const odds = choice === 'YES' ? livePred.yesOdds : livePred.noOdds;

  const betId = createUniqueTxId('bet');
  const txId = createUniqueTxId('tx');
  const newBalance = user.coins - amount;
  const potentialWinnings = Math.round(amount * odds);

  const batch = writeBatch(db);
  batch.update(doc(db, 'users', user.id), {
    coins: newBalance,
    updatedAt: serverTimestamp()
  });
  batch.set(doc(db, 'bets', betId), {
    id: betId,
    userId: user.id,
    ownerUid: authUid,
    username: user.username,
    predictionId: livePred.id,
    predictionTitle: livePred.title.slice(0, 240),
    predictionCategory: livePred.category,
    choice,
    odds,
    amount,
    potentialWinnings,
    actualWinnings: 0,
    result: 'pending',
    transactionId: txId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
  batch.set(doc(db, 'transactions', txId), {
    id: txId,
    userId: user.id,
    ownerUid: authUid,
    username: user.username,
    type: 'bet_placed',
    amount: -amount,
    balanceBefore: user.coins,
    balanceAfter: newBalance,
    status: 'completed',
    description: `Stake on "${livePred.title.slice(0, 60)}" (${choice} @ ${odds}x)`.slice(0, 300),
    referenceId: betId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });

  batch.update(doc(db, 'predictions', livePred.id), {
    totalYesVolume: nextYesVol,
    totalNoVolume: nextNoVol,
    totalParticipants: livePred.totalParticipants + 1,
    updatedAt: serverTimestamp()
  });

  try {
    await batch.commit();
    return { success: true, betId, lockedOdds: odds, lockedPayout: potentialWinnings };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `bets/${betId}`);
  }
}

export async function fsPlaceParlayBet(
  authUid: string,
  user: User,
  selections: { prediction: Prediction; choice: 'YES' | 'NO' }[],
  amount: number
): Promise<{
  success: boolean;
  error?: string;
  parlayId?: string;
  combinedOdds?: number;
  potentialWinnings?: number;
}> {
  if (selections.length < 2) {
    return { success: false, error: 'Add at least 2 predictions to place a Bet Builder combo' };
  }
  if (selections.length > 10) {
    return { success: false, error: 'Bet Builder supports up to 10 predictions per slip' };
  }
  const uniqueIds = new Set(selections.map(s => s.prediction.id));
  if (uniqueIds.size !== selections.length) {
    return { success: false, error: 'Each market can only be selected once per Bet Builder slip' };
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return { success: false, error: 'Enter a valid coin stake' };
  }
  if (user.coins < amount) {
    return { success: false, error: 'Insufficient coin balance' };
  }

  // Re-verify all selected markets live from Firestore
  const livePreds: { pred: Prediction; choice: 'YES' | 'NO' }[] = [];
  for (const sel of selections) {
    let snap;
    try {
      snap = await getDoc(doc(db, 'predictions', sel.prediction.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `predictions/${sel.prediction.id}`);
    }
    if (!snap.exists()) {
      return { success: false, error: `"${sel.prediction.title}" is no longer available` };
    }
    const livePred = mapPredictionDoc(snap.id, snap.data());
    if (livePred.status !== 'open') {
      return { success: false, error: `"${livePred.title}" is currently paused or closed` };
    }
    if (isClosingTimePassed(livePred.closingTime)) {
      return { success: false, error: `"${livePred.title}" closing time has passed` };
    }
    livePreds.push({ pred: livePred, choice: sel.choice });
  }

  const requiredMin = Math.max(MIN_BET_LIMIT, ...livePreds.map(item => item.pred.minBet));
  const allowedMax = Math.min(MAX_BET_LIMIT, ...livePreds.map(item => item.pred.maxBet));
  if (amount < requiredMin) {
    return { success: false, error: `Minimum Bet Builder stake for selected markets is ${requiredMin.toLocaleString()} coins` };
  }
  if (allowedMax >= requiredMin && amount > allowedMax) {
    return { success: false, error: `Maximum Bet Builder stake for selected markets is ${allowedMax.toLocaleString()} coins` };
  }

  const lockedLegs: ParlayLeg[] = livePreds.map(({ pred, choice }) => ({
    predictionId: pred.id,
    predictionTitle: pred.title.slice(0, 240),
    predictionCategory: pred.category,
    choice,
    odds: choice === 'YES' ? pred.yesOdds : pred.noOdds,
    status: 'pending',
    closingTime: pred.closingTime,
    outcome: null
  }));

  const rawProduct = lockedLegs.reduce((acc, l) => acc * l.odds, 1);
  const combinedOdds = Number(Math.min(100000, Math.max(1.01, rawProduct)).toFixed(2));
  const potentialWinnings = Math.round(amount * combinedOdds);
  const newBalance = user.coins - amount;
  const parlayId = createUniqueTxId('parlay');
  const txId = createUniqueTxId('tx');

  const batch = writeBatch(db);
  batch.update(doc(db, 'users', user.id), {
    coins: newBalance,
    updatedAt: serverTimestamp()
  });

  batch.set(doc(db, 'parlay_bets', parlayId), {
    id: parlayId,
    userId: user.id,
    ownerUid: authUid,
    username: user.username,
    legs: lockedLegs,
    legCount: lockedLegs.length,
    combinedOdds,
    effectiveOdds: combinedOdds,
    amount,
    potentialWinnings,
    actualWinnings: 0,
    result: 'pending',
    transactionId: txId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });

  batch.set(doc(db, 'transactions', txId), {
    id: txId,
    userId: user.id,
    ownerUid: authUid,
    username: user.username,
    type: 'bet_placed',
    amount: -amount,
    balanceBefore: user.coins,
    balanceAfter: newBalance,
    status: 'completed',
    description: `Bet Builder (${lockedLegs.length} legs @ ${combinedOdds.toFixed(2)}x)`.slice(0, 300),
    referenceId: parlayId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });

  const legVolumeShare = Math.max(1, Math.round(amount / lockedLegs.length));
  for (const { pred, choice } of livePreds) {
    batch.update(doc(db, 'predictions', pred.id), {
      totalYesVolume: choice === 'YES' ? pred.totalYesVolume + legVolumeShare : pred.totalYesVolume,
      totalNoVolume: choice === 'NO' ? pred.totalNoVolume + legVolumeShare : pred.totalNoVolume,
      totalParticipants: pred.totalParticipants + 1,
      updatedAt: serverTimestamp()
    });
  }

  try {
    await batch.commit();
    return {
      success: true,
      parlayId,
      combinedOdds,
      potentialWinnings
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `parlay_bets/${parlayId}`);
  }
}

export async function fsRequestDeposit(
  authUid: string,
  user: User,
  amount: number,
  paymentMethod: string,
  referenceNumber: string,
  notes?: string,
  proofImageUrl?: string
): Promise<{ success: boolean; error?: string }> {
  if (!Number.isFinite(amount) || amount < MIN_DEPOSIT_AMOUNT) {
    return { success: false, error: `Minimum deposit amount is ${MIN_DEPOSIT_AMOUNT.toLocaleString()} coins` };
  }
  if (!referenceNumber.trim()) return { success: false, error: 'Payment reference number is required' };
  if (
    proofImageUrl &&
    (proofImageUrl.length > 500000 || !VALID_PROOF_DATA_URL_RE.test(proofImageUrl))
  ) {
    return {
      success: false,
      error: 'Invalid or oversized payment screenshot. Please choose a JPG, PNG, or WebP image.'
    };
  }
  const depId = `dep_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const payload: Record<string, unknown> = {
    id: depId,
    userId: user.id,
    ownerUid: authUid,
    username: user.username,
    amount,
    paymentMethod: (paymentMethod.trim() || 'UPI Transfer').slice(0, 120),
    referenceNumber: referenceNumber.trim().slice(0, 120),
    notes: notes ? notes.trim().slice(0, 400) : '',
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  if (proofImageUrl) {
    payload.proofImageUrl = proofImageUrl;
  }
  try {
    await setDoc(doc(db, 'deposits', depId), payload);
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `deposits/${depId}`);
  }
}

export async function fsUploadDepositProof(
  deposit: DepositRequest,
  proofImageUrl: string
): Promise<{ success: boolean; error?: string }> {
  if (deposit.status !== 'pending') {
    return { success: false, error: 'Screenshots can only be uploaded while the deposit is pending review.' };
  }
  if (!proofImageUrl || proofImageUrl.length > 500000 || !VALID_PROOF_DATA_URL_RE.test(proofImageUrl)) {
    return {
      success: false,
      error: 'Invalid or oversized payment screenshot. Please upload a JPG, PNG, or WebP image.'
    };
  }
  try {
    await updateDoc(doc(db, 'deposits', deposit.id), {
      proofImageUrl,
      updatedAt: serverTimestamp()
    });
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `deposits/${deposit.id}`);
  }
}

export async function fsRequestWithdrawal(
  authUid: string,
  user: User,
  amount: number,
  payoutMethod: string,
  payoutDetails: string
): Promise<{ success: boolean; error?: string }> {
  if (!Number.isFinite(amount) || amount <= 0) return { success: false, error: 'Amount must be greater than 0' };
  if (amount > user.coins) return { success: false, error: `Insufficient balance. Available: ${user.coins} coins` };
  if (!payoutDetails.trim()) return { success: false, error: 'Payout address or bank details required' };

  const wdrId = `wdr_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const txId = `tx_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const newBalance = user.coins - amount;

  const batch = writeBatch(db);
  batch.update(doc(db, 'users', user.id), {
    coins: newBalance,
    updatedAt: serverTimestamp()
  });
  batch.set(doc(db, 'withdrawals', wdrId), {
    id: wdrId,
    userId: user.id,
    ownerUid: authUid,
    username: user.username,
    amount,
    payoutMethod: (payoutMethod.trim() || 'UPI Payout').slice(0, 120),
    payoutDetails: payoutDetails.trim().slice(0, 300),
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
  batch.set(doc(db, 'transactions', txId), {
    id: txId,
    userId: user.id,
    ownerUid: authUid,
    username: user.username,
    type: 'withdrawal',
    amount: -amount,
    balanceBefore: user.coins,
    balanceAfter: newBalance,
    status: 'pending',
    description: `Withdrawal request (${payoutMethod.trim() || 'UPI'})`.slice(0, 300),
    referenceId: wdrId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });

  try {
    await batch.commit();
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `withdrawals/${wdrId}`);
  }
}

// --- Admin Actions ---

export async function fsCreateUser(data: {
  username: string;
  password: string;
  fullName: string;
  email?: string;
  phone?: string;
  initialCoins?: number;
  notes?: string;
}): Promise<{ success: boolean; error?: string; user?: User }> {
  const cleanUsername = normalizeUsername(data.username);
  const cleanPassword = data.password.trim();
  const cleanFullName = data.fullName.trim();

  if (cleanUsername.length < 2 || cleanUsername.length > 64) {
    return { success: false, error: 'Username must be between 2 and 64 characters' };
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(cleanUsername)) {
    return { success: false, error: 'Username can only contain letters, numbers, underscores, and hyphens' };
  }
  if (cleanPassword.length < 4) {
    return { success: false, error: 'Password must be at least 4 characters' };
  }
  if (!cleanFullName) {
    return { success: false, error: 'Full name is required' };
  }

  const claimKey = cleanUsername.toLowerCase();
  const claimRef = doc(db, 'account_claims', claimKey);
  let existingClaim;
  try {
    existingClaim = await getDoc(claimRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `account_claims/${claimKey}`);
  }
  if (existingClaim.exists()) {
    return { success: false, error: 'Username already exists' };
  }

  const secondaryAuth = getSecondaryAuth();
  const internalEmail = usernameToInternalEmail(cleanUsername);
  const derivedPassword = deriveFirebasePassword(cleanPassword);
  let createdUid = '';

  try {
    try {
      const cred = await createUserWithEmailAndPassword(secondaryAuth, internalEmail, derivedPassword);
      createdUid = cred.user.uid;
    } catch (authErr) {
      const code = (authErr as { code?: string })?.code || '';
      if (code === 'auth/email-already-in-use') {
        try {
          const signCred = await signInWithEmailAndPassword(secondaryAuth, internalEmail, derivedPassword);
          createdUid = signCred.user.uid;
        } catch {
          return {
            success: false,
            error: 'This username already exists in authentication. Please choose another username.'
          };
        }
      } else {
        return { success: false, error: formatAuthError(authErr) };
      }
    }
  } finally {
    await signOut(secondaryAuth).catch(() => {});
  }

  const userId = `usr_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const coins = Math.max(0, Number(data.initialCoins) || 0);
  const batch = writeBatch(db);

  batch.set(doc(db, 'users', userId), {
    id: userId,
    username: cleanUsername,
    fullName: cleanFullName.slice(0, 100),
    coins,
    status: 'active',
    ownerUid: createdUid,
    notes: data.notes ? data.notes.trim().slice(0, 500) : '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });

  batch.set(claimRef, {
    userId,
    username: cleanUsername,
    accessCode: cleanPassword.slice(0, 64),
    claimedByUid: createdUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });

  batch.set(doc(db, 'usernames', claimKey), {
    id: claimKey,
    username: cleanUsername,
    userId,
    ownerUid: createdUid,
    createdAt: serverTimestamp()
  });

  const normalizedAdminPhone = data.phone ? normalizePhoneToE164(data.phone, '+91') : '';
  if (normalizedAdminPhone) {
    const phoneHash = await hashPhoneE164(normalizedAdminPhone);
    batch.set(doc(db, 'phone_accounts', phoneHash), {
      id: phoneHash,
      userId,
      username: cleanUsername,
      ownerUid: createdUid,
      authMethod: 'admin_email',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  }

  if (data.email || data.phone) {
    batch.set(doc(db, 'users', userId, 'private', 'info'), {
      ownerUid: createdUid,
      email: data.email ? data.email.trim().slice(0, 160) : '',
      phone: normalizedAdminPhone || (data.phone ? data.phone.trim().slice(0, 40) : ''),
      updatedAt: serverTimestamp()
    });
  }

  try {
    await batch.commit();
    return {
      success: true,
      user: {
        id: userId,
        username: cleanUsername,
        passwordHash: '',
        fullName: cleanFullName,
        email: data.email?.trim(),
        phone: data.phone?.trim(),
        coins,
        status: 'active',
        createdAt: new Date().toISOString(),
        notes: data.notes?.trim()
      }
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${userId}`);
  }
}

export async function fsUpdateUser(userId: string, data: Partial<User>): Promise<{ success: boolean; error?: string }> {
  const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (typeof data.fullName === 'string' && data.fullName.trim()) updates.fullName = data.fullName.trim().slice(0, 100);
  if (typeof data.notes === 'string') updates.notes = data.notes.trim().slice(0, 500);
  if (data.status === 'active' || data.status === 'suspended') updates.status = data.status;

  try {
    await updateDoc(doc(db, 'users', userId), updates);
    if (typeof data.email === 'string' || typeof data.phone === 'string') {
      await setDoc(
        doc(db, 'users', userId, 'private', 'info'),
        {
          ...(typeof data.email === 'string' ? { email: data.email.trim().slice(0, 160) } : {}),
          ...(typeof data.phone === 'string' ? { phone: data.phone.trim().slice(0, 40) } : {}),
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );
    }
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${userId}`);
  }
}

export async function fsToggleUserStatus(user: User): Promise<{ success: boolean; error?: string }> {
  const nextStatus = user.status === 'active' ? 'suspended' : 'active';
  try {
    await updateDoc(doc(db, 'users', user.id), {
      status: nextStatus,
      updatedAt: serverTimestamp()
    });
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${user.id}`);
  }
}

export async function fsResetUserPassword(user: User, newPass: string): Promise<{ success: boolean; error?: string }> {
  const clean = newPass.trim();
  if (clean.length < 4) return { success: false, error: 'Password must be at least 4 characters' };
  const claimKey = sanitizeId(user.username.toLowerCase());
  const claimRef = doc(db, 'account_claims', claimKey);

  let claimSnap;
  try {
    claimSnap = await getDoc(claimRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `account_claims/${claimKey}`);
  }

  if (claimSnap.exists()) {
    const oldAccessCode = String(claimSnap.data().accessCode || '').trim();
    if (oldAccessCode) {
      const secondaryAuth = getSecondaryAuth();
      try {
        const cred = await signInWithEmailAndPassword(
          secondaryAuth,
          usernameToInternalEmail(user.username),
          deriveFirebasePassword(oldAccessCode)
        );
        await updatePassword(cred.user, deriveFirebasePassword(clean));
      } catch (err) {
        return { success: false, error: formatAuthError(err) };
      } finally {
        await signOut(secondaryAuth).catch(() => {});
      }
    }
  }

  try {
    await updateDoc(claimRef, {
      accessCode: clean.slice(0, 64),
      updatedAt: serverTimestamp()
    });
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `account_claims/${claimKey}`);
  }
}

export async function fsChangeOwnPassword(
  user: User,
  oldPass: string,
  newPass: string
): Promise<{ success: boolean; error?: string }> {
  const cleanOld = oldPass.trim();
  const cleanNew = newPass.trim();
  if (cleanNew.length < 4) return { success: false, error: 'New password must be at least 4 characters' };
  if (!auth.currentUser || !auth.currentUser.email) {
    return { success: false, error: 'Not signed in' };
  }

  try {
    const credential = EmailAuthProvider.credential(auth.currentUser.email, deriveFirebasePassword(cleanOld));
    await reauthenticateWithCredential(auth.currentUser, credential);
    await updatePassword(auth.currentUser, deriveFirebasePassword(cleanNew));
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
      return { success: false, error: 'Current password is incorrect' };
    }
    return { success: false, error: formatAuthError(err) };
  }

  const claimKey = sanitizeId(user.username.toLowerCase());
  try {
    await updateDoc(doc(db, 'account_claims', claimKey), {
      accessCode: cleanNew.slice(0, 64),
      updatedAt: serverTimestamp()
    });
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `account_claims/${claimKey}`);
  }
}

export async function fsDeleteUser(user: User): Promise<{ success: boolean; error?: string }> {
  const claimKey = sanitizeId(user.username.toLowerCase());
  const claimRef = doc(db, 'account_claims', claimKey);

  try {
    const claimSnap = await getDoc(claimRef);
    if (claimSnap.exists()) {
      const accessCode = String(claimSnap.data().accessCode || '').trim();
      if (accessCode) {
        const secondaryAuth = getSecondaryAuth();
        try {
          const cred = await signInWithEmailAndPassword(
            secondaryAuth,
            usernameToInternalEmail(user.username),
            deriveFirebasePassword(accessCode)
          );
          await deleteFirebaseAuthUser(cred.user);
        } catch {
          // Ignore if auth account was already deleted
        } finally {
          await signOut(secondaryAuth).catch(() => {});
        }
      }
    }
  } catch {
    // Proceed with Firestore deletion even if lookup fails
  }

  let phoneHashToDelete = '';
  try {
    const privSnap = await getDoc(doc(db, 'users', user.id, 'private', 'info'));
    const rawPhone = privSnap.exists() ? String(privSnap.data().phone || '') : '';
    const e164 = normalizePhoneToE164(rawPhone, '+91');
    if (e164) phoneHashToDelete = await hashPhoneE164(e164);
  } catch {
    // Ignore
  }

  const batch = writeBatch(db);
  batch.delete(doc(db, 'users', user.id));
  batch.delete(claimRef);
  batch.delete(doc(db, 'usernames', claimKey));
  if (phoneHashToDelete) {
    batch.delete(doc(db, 'phone_accounts', phoneHashToDelete));
  }
  try {
    await batch.commit();
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${user.id}`);
  }
}

let txSequence = 0;
function createUniqueTxId(prefix = 'tx'): string {
  txSequence = (txSequence + 1) % 10000;
  return `${prefix}_${Date.now()}_${txSequence}_${Math.floor(Math.random() * 1000)}`;
}

async function resolveUserOwnerUid(userId: string, knownOwnerUid?: string): Promise<string | null> {
  if (knownOwnerUid && /^[a-zA-Z0-9_-]{1,128}$/.test(knownOwnerUid)) {
    return knownOwnerUid;
  }
  try {
    const snap = await getDoc(doc(db, 'users', userId));
    const uid = snap.exists() ? String(snap.data().ownerUid || '') : '';
    return uid && /^[a-zA-Z0-9_-]{1,128}$/.test(uid) ? uid : null;
  } catch {
    return null;
  }
}

type BatchWriteOp =
  | { kind: 'set'; ref: ReturnType<typeof doc>; data: Record<string, unknown> }
  | { kind: 'update'; ref: ReturnType<typeof doc>; data: Record<string, unknown> }
  | { kind: 'delete'; ref: ReturnType<typeof doc> };

async function commitChunkedOps(ops: BatchWriteOp[]): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    const chunk = ops.slice(i, i + CHUNK_SIZE);
    for (const op of chunk) {
      if (op.kind === 'set') batch.set(op.ref, op.data);
      else if (op.kind === 'update') batch.update(op.ref, op.data);
      else batch.delete(op.ref);
    }
    await batch.commit();
  }
}

export async function fsAdjustUserCoins(
  adminUser: User,
  targetUser: User,
  type: 'credit' | 'debit' | 'set',
  amount: number,
  reason: string
): Promise<{ success: boolean; error?: string }> {
  const amt = Math.max(0, Number(amount) || 0);
  const prev = targetUser.coins;
  let next = prev;
  if (type === 'credit') next = prev + amt;
  else if (type === 'debit') next = Math.max(0, prev - amt);
  else next = amt;

  const logId = createUniqueTxId('clog');
  const cleanReason = (reason.trim() || 'Admin adjustment').slice(0, 300);
  const ownerUid = await resolveUserOwnerUid(targetUser.id, targetUser.ownerUid);

  const batch = writeBatch(db);

  batch.update(doc(db, 'users', targetUser.id), {
    coins: next,
    updatedAt: serverTimestamp()
  });

  batch.set(doc(db, 'coinLogs', logId), {
    id: logId,
    userId: targetUser.id,
    username: targetUser.username,
    adminId: adminUser.id || 'usr_admin',
    adminUsername: adminUser.username || 'admin',
    type,
    amount: amt,
    previousBalance: prev,
    newBalance: next,
    reason: cleanReason,
    createdAt: serverTimestamp()
  });

  if (ownerUid && next !== prev) {
    const txId = createUniqueTxId('tx');
    const diff = next - prev;
    batch.set(doc(db, 'transactions', txId), {
      id: txId,
      userId: targetUser.id,
      ownerUid,
      username: targetUser.username,
      type: diff >= 0 ? 'admin_credit' : 'admin_debit',
      amount: diff,
      balanceBefore: prev,
      balanceAfter: next,
      status: 'completed',
      description: cleanReason,
      referenceId: logId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  }

  try {
    await batch.commit();
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${targetUser.id}`);
  }
}

export async function fsCreatePrediction(
  data: Omit<Prediction, 'id' | 'createdAt' | 'totalYesVolume' | 'totalNoVolume' | 'totalParticipants' | 'outcome'>
): Promise<{ success: boolean; error?: string; prediction?: Prediction }> {
  const id = `pred_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const clampedMin = Math.max(MIN_BET_LIMIT, Math.min(MAX_BET_LIMIT - 1, Number(data.minBet) || MIN_BET_LIMIT));
  const clampedMax = Math.min(MAX_BET_LIMIT, Math.max(clampedMin + 1, Number(data.maxBet) || MAX_BET_LIMIT));
  const clampedYesOdds = normalizeOdds(data.yesOdds, DEFAULT_YES_ODDS);
  const clampedNoOdds = normalizeOdds(data.noOdds, DEFAULT_NO_ODDS);
  const payload: Record<string, unknown> = {
    id,
    title: data.title.trim().slice(0, 240),
    subtitle: data.subtitle.trim().slice(0, 200),
    category: data.category,
    yesOdds: clampedYesOdds,
    noOdds: clampedNoOdds,
    minBet: clampedMin,
    maxBet: clampedMax,
    closingTime: data.closingTime,
    status: data.status || 'open',
    outcome: null,
    totalYesVolume: 0,
    totalNoVolume: 0,
    totalParticipants: 0,
    iconName: data.iconName || 'trophy',
    description: data.description ? data.description.slice(0, 1000) : '',
    ...(data.cricketMatchId ? { cricketMatchId: data.cricketMatchId.slice(0, 64) } : {}),
    ...(data.cricketLeagueId ? { cricketLeagueId: data.cricketLeagueId.slice(0, 64) } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  try {
    await setDoc(doc(db, 'predictions', id), payload);
    return {
      success: true,
      prediction: {
        ...data,
        yesOdds: clampedYesOdds,
        noOdds: clampedNoOdds,
        minBet: clampedMin,
        maxBet: clampedMax,
        id,
        outcome: null,
        totalYesVolume: 0,
        totalNoVolume: 0,
        totalParticipants: 0,
        createdAt: new Date().toISOString()
      }
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `predictions/${id}`);
  }
}

export async function fsUpdatePrediction(id: string, data: Partial<Prediction>): Promise<{ success: boolean; error?: string }> {
  const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (typeof data.title === 'string') updates.title = data.title.trim().slice(0, 240);
  if (typeof data.subtitle === 'string') updates.subtitle = data.subtitle.trim().slice(0, 200);
  if (data.category) updates.category = data.category;
  if (typeof data.yesOdds === 'number') updates.yesOdds = normalizeOdds(data.yesOdds, DEFAULT_YES_ODDS);
  if (typeof data.noOdds === 'number') updates.noOdds = normalizeOdds(data.noOdds, DEFAULT_NO_ODDS);
  if (typeof data.minBet === 'number') {
    updates.minBet = Math.max(MIN_BET_LIMIT, Math.min(MAX_BET_LIMIT - 1, data.minBet));
  }
  if (typeof data.maxBet === 'number') {
    const minRef = typeof updates.minBet === 'number' ? updates.minBet : MIN_BET_LIMIT;
    updates.maxBet = Math.min(MAX_BET_LIMIT, Math.max(minRef + 1, data.maxBet));
  }
  if (typeof data.closingTime === 'string') updates.closingTime = data.closingTime;
  if (typeof data.description === 'string') updates.description = data.description.slice(0, 1000);
  if (data.status) updates.status = data.status;
  if (data.cricketMatchId !== undefined) updates.cricketMatchId = data.cricketMatchId ? data.cricketMatchId.slice(0, 64) : null;
  if (data.cricketLeagueId !== undefined) updates.cricketLeagueId = data.cricketLeagueId ? data.cricketLeagueId.slice(0, 64) : null;

  try {
    await updateDoc(doc(db, 'predictions', id), updates);
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `predictions/${id}`);
  }
}

async function applyMarketResolutionToParlays(
  predictionId: string,
  outcome: 'YES' | 'NO' | 'VOID',
  nowIso: string,
  userCoins: Map<string, number>,
  userOwnerUids: Map<string, string>,
  ops: BatchWriteOp[]
): Promise<{ parlayWinnersCount: number; parlayPayout: number }> {
  let parlayWinnersCount = 0;
  let parlayPayout = 0;

  let pendingSnap;
  try {
    pendingSnap = await getDocs(query(collection(db, 'parlay_bets'), where('result', '==', 'pending')));
  } catch {
    return { parlayWinnersCount: 0, parlayPayout: 0 };
  }

  for (const pDoc of pendingSnap.docs) {
    const parlay = mapParlayBetDoc(pDoc.id, pDoc.data());
    const hasLeg = parlay.legs.some(l => l.predictionId === predictionId && l.status === 'pending');
    if (!hasLeg) continue;

    const updatedLegs = parlay.legs.map(l => {
      if (l.predictionId !== predictionId || l.status !== 'pending') return l;
      const legStatus: ParlayLeg['status'] =
        outcome === 'VOID' ? 'voided' : l.choice === outcome ? 'won' : 'lost';
      return {
        ...l,
        status: legStatus,
        outcome
      };
    });

    const hasLost = updatedLegs.some(l => l.status === 'lost');
    const hasPending = updatedLegs.some(l => l.status === 'pending');
    const wonLegs = updatedLegs.filter(l => l.status === 'won');
    const activeNonVoidLegs = updatedLegs.filter(l => l.status === 'won' || l.status === 'pending');

    const effectiveProduct = activeNonVoidLegs.reduce((acc, l) => acc * l.odds, 1);
    const nextEffectiveOdds =
      activeNonVoidLegs.length === 0 ? 1 : Number(Math.min(100000, Math.max(1, effectiveProduct)).toFixed(2));
    const nextPotentialWinnings = Math.round(parlay.amount * nextEffectiveOdds);

    if (hasLost) {
      ops.push({
        kind: 'update',
        ref: doc(db, 'parlay_bets', parlay.id),
        data: {
          legs: updatedLegs,
          effectiveOdds: nextEffectiveOdds,
          potentialWinnings: nextPotentialWinnings,
          result: 'lost',
          actualWinnings: 0,
          settledAt: nowIso,
          updatedAt: serverTimestamp()
        }
      });
    } else if (!hasPending) {
      const isAllVoided = wonLegs.length === 0;
      const payoutAmount = isAllVoided ? parlay.amount : nextPotentialWinnings;
      const nextResult: ParlayBet['result'] = isAllVoided ? 'voided' : 'won';

      ops.push({
        kind: 'update',
        ref: doc(db, 'parlay_bets', parlay.id),
        data: {
          legs: updatedLegs,
          effectiveOdds: nextEffectiveOdds,
          potentialWinnings: nextPotentialWinnings,
          result: nextResult,
          actualWinnings: payoutAmount,
          settledAt: nowIso,
          updatedAt: serverTimestamp()
        }
      });

      const cur = userCoins.get(parlay.userId);
      const ownerUid =
        userOwnerUids.get(parlay.userId) || (await resolveUserOwnerUid(parlay.userId, parlay.ownerUid));
      if (cur !== undefined) {
        const nextBal = cur + payoutAmount;
        userCoins.set(parlay.userId, nextBal);
        if (ownerUid) {
          const txId = createUniqueTxId('tx');
          ops.push({
            kind: 'set',
            ref: doc(db, 'transactions', txId),
            data: {
              id: txId,
              userId: parlay.userId,
              ownerUid,
              username: parlay.username,
              type: isAllVoided ? 'bet_refund' : 'bet_won',
              amount: payoutAmount,
              balanceBefore: cur,
              balanceAfter: nextBal,
              status: 'completed',
              description: isAllVoided
                ? `Bet Builder void refund (${parlay.legCount} legs)`.slice(0, 300)
                : `Bet Builder WON (${parlay.legCount} legs @ ${nextEffectiveOdds.toFixed(2)}x)`.slice(0, 300),
              referenceId: parlay.id,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp()
            }
          });
        }
      }
      if (!isAllVoided) {
        parlayWinnersCount += 1;
        parlayPayout += payoutAmount;
      }
    } else {
      ops.push({
        kind: 'update',
        ref: doc(db, 'parlay_bets', parlay.id),
        data: {
          legs: updatedLegs,
          effectiveOdds: nextEffectiveOdds,
          potentialWinnings: nextPotentialWinnings,
          updatedAt: serverTimestamp()
        }
      });
    }
  }

  return { parlayWinnersCount, parlayPayout };
}

export async function fsDeletePrediction(
  id: string,
  bets: Bet[],
  users: User[]
): Promise<{ success: boolean; error?: string; refundedCount: number; refundedTotal: number }> {
  const pendingBets = bets.filter(b => b.predictionId === id && b.result === 'pending');
  let refundedCount = 0;
  let refundedTotal = 0;
  const userCoins = new Map<string, number>(users.map(u => [u.id, u.coins]));
  const userOwnerUids = new Map<string, string>();
  for (const u of users) {
    if (u.ownerUid) userOwnerUids.set(u.id, u.ownerUid);
  }
  for (const b of pendingBets) {
    if (b.ownerUid && !userOwnerUids.has(b.userId)) userOwnerUids.set(b.userId, b.ownerUid);
  }

  const ops: BatchWriteOp[] = [{ kind: 'delete', ref: doc(db, 'predictions', id) }];
  const nowIso = new Date().toISOString();

  for (const bet of pendingBets) {
    ops.push({
      kind: 'update',
      ref: doc(db, 'bets', bet.id),
      data: {
        result: 'voided',
        actualWinnings: bet.amount,
        settledAt: nowIso,
        updatedAt: serverTimestamp()
      }
    });
    const cur = userCoins.get(bet.userId);
    const ownerUid = userOwnerUids.get(bet.userId) || (await resolveUserOwnerUid(bet.userId, bet.ownerUid));
    if (cur !== undefined) {
      const nextBal = cur + bet.amount;
      userCoins.set(bet.userId, nextBal);
      if (ownerUid) {
        const txId = createUniqueTxId('tx');
        ops.push({
          kind: 'set',
          ref: doc(db, 'transactions', txId),
          data: {
            id: txId,
            userId: bet.userId,
            ownerUid,
            username: bet.username,
            type: 'bet_refund',
            amount: bet.amount,
            balanceBefore: cur,
            balanceAfter: nextBal,
            status: 'completed',
            description: `Market removed refund: "${bet.predictionTitle.slice(0, 60)}"`.slice(0, 300),
            referenceId: bet.id,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          }
        });
      }
    }
    refundedCount += 1;
    refundedTotal += bet.amount;
  }

  await applyMarketResolutionToParlays(id, 'VOID', nowIso, userCoins, userOwnerUids, ops);

  for (const [uid, nextCoins] of userCoins.entries()) {
    const orig = users.find(u => u.id === uid);
    if (orig && orig.coins !== nextCoins) {
      ops.push({
        kind: 'update',
        ref: doc(db, 'users', uid),
        data: { coins: nextCoins, updatedAt: serverTimestamp() }
      });
    }
  }

  try {
    await commitChunkedOps(ops);
    return { success: true, refundedCount, refundedTotal };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `predictions/${id}`);
  }
}

export async function fsSettlePrediction(
  predictionId: string,
  outcome: 'YES' | 'NO' | 'VOID',
  adminUsername: string,
  bets: Bet[],
  users: User[]
): Promise<{ success: boolean; error?: string; winnersCount: number; totalPayout: number; alreadySettled?: boolean }> {
  // Guard against double-settlement by checking latest prediction state in Firestore
  try {
    const predSnap = await getDoc(doc(db, 'predictions', predictionId));
    if (!predSnap.exists()) {
      return { success: false, error: 'Prediction not found', winnersCount: 0, totalPayout: 0 };
    }
    if (predSnap.data()?.status === 'settled') {
      return { success: true, winnersCount: 0, totalPayout: 0, alreadySettled: true };
    }
  } catch {
    // Proceed with local state guard if transient read issue
  }

  const nowIso = new Date().toISOString();
  let pendingBets: Bet[] = bets.filter(b => b.predictionId === predictionId && b.result === 'pending');
  try {
    const freshBetsSnap = await getDocs(
      query(
        collection(db, 'bets'),
        where('predictionId', '==', predictionId),
        where('result', '==', 'pending')
      )
    );
    pendingBets = freshBetsSnap.docs.map(d => mapBetDoc(d.id, d.data()));
  } catch {
    // Fall back to passed-in bets snapshot
  }

  const origUserCoins = new Map<string, number>(users.map(u => [u.id, u.coins]));
  const userCoins = new Map<string, number>(users.map(u => [u.id, u.coins]));
  const userOwnerUids = new Map<string, string>();
  for (const u of users) {
    if (u.ownerUid) userOwnerUids.set(u.id, u.ownerUid);
  }
  for (const b of pendingBets) {
    if (b.ownerUid && !userOwnerUids.has(b.userId)) userOwnerUids.set(b.userId, b.ownerUid);
  }

  // Refresh affected users from Firestore so sequential auto-settlements never overwrite stale coin balances
  const affectedUserIds = new Set<string>(pendingBets.map(b => b.userId));
  try {
    const pendingParlaysSnap = await getDocs(query(collection(db, 'parlay_bets'), where('result', '==', 'pending')));
    for (const pDoc of pendingParlaysSnap.docs) {
      const pData = mapParlayBetDoc(pDoc.id, pDoc.data());
      if (pData.legs.some(l => l.predictionId === predictionId && l.status === 'pending')) {
        affectedUserIds.add(pData.userId);
        if (pData.ownerUid && !userOwnerUids.has(pData.userId)) {
          userOwnerUids.set(pData.userId, pData.ownerUid);
        }
      }
    }
  } catch {
    // Parlay refresh handled inside applyMarketResolutionToParlays
  }

  for (const uid of affectedUserIds) {
    try {
      const uSnap = await getDoc(doc(db, 'users', uid));
      if (uSnap.exists()) {
        const uData = uSnap.data();
        const latestCoins = Number(uData.coins ?? 0);
        origUserCoins.set(uid, latestCoins);
        userCoins.set(uid, latestCoins);
        if (typeof uData.ownerUid === 'string' && uData.ownerUid) {
          userOwnerUids.set(uid, uData.ownerUid);
        }
      }
    } catch {
      // Keep fallback coins
    }
  }

  let winnersCount = 0;
  let totalPayout = 0;

  const ops: BatchWriteOp[] = [
    {
      kind: 'update',
      ref: doc(db, 'predictions', predictionId),
      data: {
        status: 'settled',
        outcome,
        settledAt: nowIso,
        settledBy: adminUsername.slice(0, 64),
        updatedAt: serverTimestamp()
      }
    }
  ];

  for (const bet of pendingBets) {
    const cur = userCoins.get(bet.userId);
    const ownerUid = userOwnerUids.get(bet.userId) || (await resolveUserOwnerUid(bet.userId, bet.ownerUid));

    if (outcome === 'VOID') {
      ops.push({
        kind: 'update',
        ref: doc(db, 'bets', bet.id),
        data: {
          result: 'voided',
          actualWinnings: bet.amount,
          settledAt: nowIso,
          updatedAt: serverTimestamp()
        }
      });
      if (cur !== undefined) {
        const nextBal = cur + bet.amount;
        userCoins.set(bet.userId, nextBal);
        if (ownerUid) {
          const txId = createUniqueTxId('tx');
          ops.push({
            kind: 'set',
            ref: doc(db, 'transactions', txId),
            data: {
              id: txId,
              userId: bet.userId,
              ownerUid,
              username: bet.username,
              type: 'bet_refund',
              amount: bet.amount,
              balanceBefore: cur,
              balanceAfter: nextBal,
              status: 'completed',
              description: `Market voided refund: "${bet.predictionTitle.slice(0, 60)}"`.slice(0, 300),
              referenceId: bet.id,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp()
            }
          });
        }
      }
    } else if (bet.choice === outcome) {
      ops.push({
        kind: 'update',
        ref: doc(db, 'bets', bet.id),
        data: {
          result: 'won',
          actualWinnings: bet.potentialWinnings,
          settledAt: nowIso,
          updatedAt: serverTimestamp()
        }
      });
      if (cur !== undefined) {
        const nextBal = cur + bet.potentialWinnings;
        userCoins.set(bet.userId, nextBal);
        if (ownerUid) {
          const txId = createUniqueTxId('tx');
          ops.push({
            kind: 'set',
            ref: doc(db, 'transactions', txId),
            data: {
              id: txId,
              userId: bet.userId,
              ownerUid,
              username: bet.username,
              type: 'bet_won',
              amount: bet.potentialWinnings,
              balanceBefore: cur,
              balanceAfter: nextBal,
              status: 'completed',
              description: `Won "${bet.predictionTitle.slice(0, 55)}" (${bet.choice} @ ${bet.odds}x)`.slice(0, 300),
              referenceId: bet.id,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp()
            }
          });
        }
      }
      winnersCount += 1;
      totalPayout += bet.potentialWinnings;
    } else {
      ops.push({
        kind: 'update',
        ref: doc(db, 'bets', bet.id),
        data: {
          result: 'lost',
          actualWinnings: 0,
          settledAt: nowIso,
          updatedAt: serverTimestamp()
        }
      });
    }
  }

  const parlayRes = await applyMarketResolutionToParlays(
    predictionId,
    outcome,
    nowIso,
    userCoins,
    userOwnerUids,
    ops
  );
  winnersCount += parlayRes.parlayWinnersCount;
  totalPayout += parlayRes.parlayPayout;

  for (const [uid, nextCoins] of userCoins.entries()) {
    const prevCoins = origUserCoins.get(uid);
    if (prevCoins !== undefined && prevCoins !== nextCoins) {
      ops.push({
        kind: 'update',
        ref: doc(db, 'users', uid),
        data: { coins: nextCoins, updatedAt: serverTimestamp() }
      });
    }
  }

  try {
    await commitChunkedOps(ops);
    return { success: true, winnersCount, totalPayout };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `predictions/${predictionId}`);
  }
}

export async function fsReviewDeposit(
  deposit: DepositRequest,
  action: 'approve' | 'reject',
  adminUsername: string,
  targetUser: User | undefined,
  adminRemark?: string
): Promise<{ success: boolean; error?: string }> {
  const status = action === 'approve' ? 'approved' : 'rejected';
  const ownerUid = await resolveUserOwnerUid(deposit.userId, targetUser?.ownerUid || deposit.ownerUid);

  const batch = writeBatch(db);
  batch.update(doc(db, 'deposits', deposit.id), {
    status,
    reviewedAt: new Date().toISOString(),
    reviewedBy: adminUsername.slice(0, 64),
    adminRemark: adminRemark ? adminRemark.trim().slice(0, 400) : '',
    updatedAt: serverTimestamp()
  });

  if (action === 'approve' && targetUser) {
    const nextBalance = targetUser.coins + deposit.amount;
    batch.update(doc(db, 'users', targetUser.id), {
      coins: nextBalance,
      updatedAt: serverTimestamp()
    });
    if (ownerUid) {
      const txId = createUniqueTxId('tx');
      batch.set(doc(db, 'transactions', txId), {
        id: txId,
        userId: targetUser.id,
        ownerUid,
        username: targetUser.username,
        type: 'deposit',
        amount: deposit.amount,
        balanceBefore: targetUser.coins,
        balanceAfter: nextBalance,
        status: 'completed',
        description: `Deposit approved (${deposit.paymentMethod} · Ref: ${deposit.referenceNumber})`.slice(0, 300),
        referenceId: deposit.id,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
  } else if (action === 'reject' && targetUser && ownerUid) {
    const txId = createUniqueTxId('tx');
    const remarkNote = adminRemark?.trim() ? ` · ${adminRemark.trim()}` : '';
    batch.set(doc(db, 'transactions', txId), {
      id: txId,
      userId: targetUser.id,
      ownerUid,
      username: targetUser.username,
      type: 'deposit',
      amount: 0,
      balanceBefore: targetUser.coins,
      balanceAfter: targetUser.coins,
      status: 'rejected',
      description: `Deposit rejected (${deposit.amount} coins · Ref: ${deposit.referenceNumber}${remarkNote})`.slice(0, 300),
      referenceId: deposit.id,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  }

  try {
    await batch.commit();
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `deposits/${deposit.id}`);
  }
}

const VALID_PROOF_DATA_URL_RE = /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;

export async function fsReviewWithdrawal(
  withdrawal: WithdrawalRequest,
  action: 'approve' | 'reject' | 'processing',
  adminUsername: string,
  targetUser: User | undefined,
  adminRemark?: string,
  proofImageUrl?: string
): Promise<{ success: boolean; error?: string }> {
  const status = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'processing';
  const txStatus = action === 'approve' ? 'completed' : action === 'reject' ? 'rejected' : 'processing';
  const ownerUid = await resolveUserOwnerUid(withdrawal.userId, targetUser?.ownerUid || withdrawal.ownerUid);

  const cleanProofUrl =
    action === 'approve' &&
    proofImageUrl &&
    proofImageUrl.length <= 500000 &&
    VALID_PROOF_DATA_URL_RE.test(proofImageUrl)
      ? proofImageUrl
      : undefined;

  // Locate original pending/processing withdrawal transaction so its status stays in sync
  let existingTxDocs: { id: string }[] = [];
  try {
    const txSnap = await getDocs(
      query(collection(db, 'transactions'), where('referenceId', '==', withdrawal.id), limit(5))
    );
    existingTxDocs = txSnap.docs
      .filter(d => d.data().type === 'withdrawal' && Number(d.data().amount) < 0)
      .map(d => ({ id: d.id }));
  } catch {
    // Proceed even if lookup finds nothing
  }

  const withdrawalUpdates: Record<string, unknown> = {
    status,
    reviewedAt: new Date().toISOString(),
    reviewedBy: adminUsername.slice(0, 64),
    adminRemark: adminRemark ? adminRemark.trim().slice(0, 400) : '',
    updatedAt: serverTimestamp()
  };
  if (cleanProofUrl) {
    withdrawalUpdates.proofImageUrl = cleanProofUrl;
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'withdrawals', withdrawal.id), withdrawalUpdates);

  for (const txDoc of existingTxDocs) {
    batch.update(doc(db, 'transactions', txDoc.id), {
      status: txStatus,
      updatedAt: serverTimestamp()
    });
  }

  if (action === 'reject' && targetUser) {
    const nextBalance = targetUser.coins + withdrawal.amount;
    batch.update(doc(db, 'users', targetUser.id), {
      coins: nextBalance,
      updatedAt: serverTimestamp()
    });
    if (ownerUid) {
      const txId = createUniqueTxId('tx');
      const remarkNote = adminRemark?.trim() ? ` (${adminRemark.trim()})` : '';
      batch.set(doc(db, 'transactions', txId), {
        id: txId,
        userId: targetUser.id,
        ownerUid,
        username: targetUser.username,
        type: 'withdrawal',
        amount: withdrawal.amount,
        balanceBefore: targetUser.coins,
        balanceAfter: nextBalance,
        status: 'completed',
        description: `Withdrawal rejected — coins refunded${remarkNote}`.slice(0, 300),
        referenceId: withdrawal.id,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
  }

  try {
    await batch.commit();
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `withdrawals/${withdrawal.id}`);
  }
}

export async function fsUploadWithdrawalProof(
  withdrawal: WithdrawalRequest,
  proofImageUrl: string,
  adminUsername: string,
  adminRemark?: string
): Promise<{ success: boolean; error?: string }> {
  if (!proofImageUrl || proofImageUrl.length > 500000 || !VALID_PROOF_DATA_URL_RE.test(proofImageUrl)) {
    return {
      success: false,
      error: 'Invalid or oversized screenshot. Please upload a JPG, PNG, or WebP image.'
    };
  }

  const updates: Record<string, unknown> = {
    proofImageUrl,
    reviewedAt: new Date().toISOString(),
    reviewedBy: adminUsername.slice(0, 64),
    updatedAt: serverTimestamp()
  };
  if (typeof adminRemark === 'string') {
    updates.adminRemark = adminRemark.trim().slice(0, 400);
  }

  try {
    await updateDoc(doc(db, 'withdrawals', withdrawal.id), updates);
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `withdrawals/${withdrawal.id}`);
  }
}

export async function fsUpdateGlobalPaymentGateway(
  config: Omit<PaymentGatewayConfig, 'updatedAt'>
): Promise<{ success: boolean; error?: string }> {
  const qr = config.qrCodeImageUrl ? String(config.qrCodeImageUrl) : null;
  if (qr && (qr.length > 500000 || !VALID_PROOF_DATA_URL_RE.test(qr))) {
    return {
      success: false,
      error: 'Invalid or oversized QR code image. Please upload a JPG, PNG, or WebP QR code.'
    };
  }
  try {
    await setDoc(doc(db, 'settings', 'paymentGateway'), {
      title: (config.title || 'Official Admin Payment Gateway').trim().slice(0, 120),
      instructions: (config.instructions || '').trim().slice(0, 1000),
      channels: (config.channels || []).slice(0, 20).map(c => ({
        id: c.id || `gw_${Date.now()}`,
        label: String(c.label || '').trim(),
        value: String(c.value || '').trim(),
        enabled: c.enabled !== false
      })),
      qrCodeImageUrl: qr,
      updatedAt: serverTimestamp()
    });
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/paymentGateway');
  }
}

export async function fsUpdateUserPaymentGateway(
  userId: string,
  config: Omit<PaymentGatewayConfig, 'updatedAt'> | null
): Promise<{ success: boolean; error?: string }> {
  const qr = config?.qrCodeImageUrl ? String(config.qrCodeImageUrl) : null;
  if (qr && (qr.length > 500000 || !VALID_PROOF_DATA_URL_RE.test(qr))) {
    return {
      success: false,
      error: 'Invalid or oversized QR code image. Please upload a JPG, PNG, or WebP QR code.'
    };
  }
  try {
    await updateDoc(doc(db, 'users', userId), {
      customPaymentGateway: config
        ? {
            title: (config.title || 'Assigned Payment Gateway').trim().slice(0, 120),
            instructions: (config.instructions || '').trim().slice(0, 1000),
            channels: (config.channels || []).slice(0, 20),
            qrCodeImageUrl: qr,
            updatedAt: new Date().toISOString()
          }
        : null,
      updatedAt: serverTimestamp()
    });
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${userId}`);
  }
}

export async function fsUpdateWhatsAppSupport(
  config: Omit<WhatsAppSupportConfig, 'updatedAt'>
): Promise<{ success: boolean; error?: string }> {
  try {
    await setDoc(doc(db, 'settings', 'whatsappSupport'), {
      enabled: Boolean(config.enabled),
      phoneNumber: (config.phoneNumber || '').trim().slice(0, 40),
      buttonLabel: (config.buttonLabel || 'WhatsApp Support').trim().slice(0, 60),
      defaultMessage: (config.defaultMessage || 'Hello Admin, I need assistance with my ApexPredict account.')
        .trim()
        .slice(0, 300),
      updatedAt: serverTimestamp()
    });
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/whatsappSupport');
  }
}

export async function fsUpdateAdminNotifications(
  config: Omit<AdminNotificationConfig, 'updatedAt'>
): Promise<{ success: boolean; error?: string }> {
  const cleanTopic = (config.ntfyTopic || '').trim().slice(0, 64);
  if (cleanTopic && !/^[a-zA-Z0-9_-]{6,64}$/.test(cleanTopic)) {
    return {
      success: false,
      error: 'ntfy topic must be 6–64 characters using only letters, numbers, hyphens, or underscores'
    };
  }
  const cleanChatId = (config.telegramChatId || '').trim().slice(0, 20);
  if (cleanChatId && !/^-?[0-9]{5,20}$/.test(cleanChatId)) {
    return {
      success: false,
      error: 'Telegram Chat ID must be a valid numeric ID (e.g. 123456789)'
    };
  }
  try {
    await setDoc(doc(db, 'settings', 'adminNotifications'), {
      enabled: Boolean(config.enabled),
      browserEnabled: Boolean(config.browserEnabled),
      soundEnabled: Boolean(config.soundEnabled),
      ntfyEnabled: Boolean(config.ntfyEnabled),
      ntfyTopic: cleanTopic,
      telegramEnabled: Boolean(config.telegramEnabled),
      telegramChatId: cleanChatId,
      updatedAt: serverTimestamp()
    });
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/adminNotifications');
  }
}

// --- New ID Live Chat Helpers ---

export function generateSecureChatId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = new Uint8Array(24);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let token = 'chat_';
  for (let i = 0; i < bytes.length; i++) {
    token += alphabet[bytes[i] % alphabet.length];
  }
  return token;
}

export function getUserSupportChatId(userId: string): string {
  const base = `chat_user_${sanitizeId(userId)}`;
  return base.length >= 24 ? base : `${base}_apxsupport`.slice(0, 128);
}

export function extractIssuedChatIdFromNotes(notes?: string): string | null {
  if (!notes) return null;
  const match = notes.match(/Issued via Live ID Chat \(([a-zA-Z0-9_-]{20,128})\)/);
  return match ? match[1] : null;
}

export function subscribeUserOwnedIdChats(
  ownerUid: string,
  onThreads: (threads: IdChatThread[]) => void
): Unsubscribe {
  const q = query(collection(db, 'id_chats'), where('ownerUid', '==', ownerUid));
  return onSnapshot(
    q,
    snap => {
      const threads = snap.docs
        .map(d => mapIdChatDoc(d.id, d.data()))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      onThreads(threads);
    },
    () => {
      // Non-critical fallback: primary & local chat subscriptions remain active
    }
  );
}

export function subscribeIdChatThread(
  chatId: string,
  onThread: (thread: IdChatThread | null, meta?: { hasPendingWrites: boolean }) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'id_chats', chatId),
    snap => {
      if (!snap.exists()) {
        onThread(null, { hasPendingWrites: snap.metadata.hasPendingWrites });
        return;
      }
      onThread(mapIdChatDoc(snap.id, snap.data()), {
        hasPendingWrites: snap.metadata.hasPendingWrites
      });
    },
    error => handleFirestoreError(error, OperationType.GET, `id_chats/${chatId}`)
  );
}

export function subscribeIdChatMessages(
  chatId: string,
  onMessages: (messages: IdChatMessage[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'id_chats', chatId, 'messages'),
    snap => {
      const list = snap.docs
        .map(d => mapIdChatMessageDoc(d.id, d.data()))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      onMessages(list);
    },
    error => handleFirestoreError(error, OperationType.LIST, `id_chats/${chatId}/messages`)
  );
}

export async function fsSendVisitorIdChatMessage(params: {
  chatId: string;
  userId?: string;
  username?: string;
  visitorName: string;
  contactInfo?: string;
  requestedUsername?: string;
  text: string;
  imageUrl?: string;
}): Promise<{ success: boolean; error?: string }> {
  const cleanChatId = sanitizeId(params.chatId);
  if (cleanChatId.length < 20) {
    return { success: false, error: 'Invalid chat session ID' };
  }
  const cleanImageUrl =
    params.imageUrl &&
    /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(params.imageUrl) &&
    params.imageUrl.length <= 500000
      ? params.imageUrl
      : undefined;
  const trimmedText = params.text.trim().slice(0, 1000) || (cleanImageUrl ? '[Photo]' : '');
  if (!trimmedText) {
    return { success: false, error: 'Message or photo is required' };
  }
  const cleanName = params.visitorName.trim().slice(0, 80) || 'New Player';
  const threadRef = doc(db, 'id_chats', cleanChatId);

  let existingSnap;
  try {
    existingSnap = await getDoc(threadRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `id_chats/${cleanChatId}`);
  }

  const currentUid = auth.currentUser?.uid;

  if (!existingSnap.exists()) {
    try {
      const threadPayload: Record<string, unknown> = {
        id: cleanChatId,
        visitorName: cleanName,
        contactInfo: (params.contactInfo || '').trim().slice(0, 80),
        requestedUsername: (params.requestedUsername || '').trim().slice(0, 64),
        status: 'open',
        lastMessage: trimmedText.slice(0, 500),
        unreadByAdmin: true,
        unreadByUser: false,
        hiddenByAdmin: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };
      if (params.userId) {
        threadPayload.userId = sanitizeId(params.userId);
      }
      if (params.userId && currentUid) {
        threadPayload.ownerUid = currentUid;
      }
      if (params.username) {
        threadPayload.username = normalizeUsername(params.username).slice(0, 64);
      }
      await setDoc(threadRef, threadPayload);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `id_chats/${cleanChatId}`);
    }
  } else {
    try {
      const existingData = existingSnap.data();
      const updatePayload: Record<string, unknown> = {
        lastMessage: trimmedText.slice(0, 500),
        unreadByAdmin: true,
        unreadByUser: false,
        hiddenByAdmin: false,
        updatedAt: serverTimestamp()
      };
      if (params.userId && currentUid && !existingData?.ownerUid) {
        updatePayload.ownerUid = currentUid;
      }
      await updateDoc(threadRef, updatePayload);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `id_chats/${cleanChatId}`);
    }
  }

  const msgId = `msg_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
  const msgPayload: Record<string, unknown> = {
    id: msgId,
    chatId: cleanChatId,
    senderRole: 'user',
    senderName: cleanName,
    text: trimmedText,
    createdAt: serverTimestamp()
  };
  if (cleanImageUrl) {
    msgPayload.imageUrl = cleanImageUrl;
  }

  try {
    await setDoc(doc(db, 'id_chats', cleanChatId, 'messages', msgId), msgPayload);
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `id_chats/${cleanChatId}/messages/${msgId}`);
  }
}

export async function fsMarkIdChatRead(
  chatId: string,
  role: 'user' | 'admin'
): Promise<void> {
  const cleanChatId = sanitizeId(chatId);
  if (cleanChatId.length < 20) return;
  try {
    const threadRef = doc(db, 'id_chats', cleanChatId);
    const snap = await getDoc(threadRef);
    if (!snap.exists()) return;
    await updateDoc(threadRef, {
      ...(role === 'admin' ? { unreadByAdmin: false } : { unreadByUser: false }),
      updatedAt: serverTimestamp()
    });
  } catch {
    // Non-critical read receipt update
  }
}

export async function fsAdminSendIdChatReply(params: {
  chatId: string;
  adminName: string;
  text: string;
  imageUrl?: string;
  issuedUserId?: string;
  issuedUsername?: string;
  issuedPassword?: string;
  nextStatus?: IdChatStatus;
}): Promise<{ success: boolean; error?: string }> {
  const cleanChatId = sanitizeId(params.chatId);
  const cleanImageUrl =
    params.imageUrl &&
    /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(params.imageUrl) &&
    params.imageUrl.length <= 500000
      ? params.imageUrl
      : undefined;
  const trimmedText = params.text.trim().slice(0, 1000) || (cleanImageUrl ? '[Photo]' : '');
  if (!trimmedText) return { success: false, error: 'Message or photo is required' };

  const msgId = `msg_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
  const msgPayload: Record<string, unknown> = {
    id: msgId,
    chatId: cleanChatId,
    senderRole: 'admin',
    senderName: params.adminName.trim().slice(0, 80) || 'Admin',
    text: trimmedText,
    createdAt: serverTimestamp()
  };
  if (cleanImageUrl) {
    msgPayload.imageUrl = cleanImageUrl;
  }
  if (params.issuedUsername) {
    msgPayload.issuedUsername = params.issuedUsername.trim().slice(0, 64);
  }
  if (params.issuedPassword) {
    msgPayload.issuedPassword = params.issuedPassword.trim().slice(0, 64);
  }

  try {
    await setDoc(doc(db, 'id_chats', cleanChatId, 'messages', msgId), msgPayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `id_chats/${cleanChatId}/messages/${msgId}`);
  }

  const threadUpdates: Record<string, unknown> = {
    lastMessage: trimmedText.slice(0, 500),
    unreadByAdmin: false,
    unreadByUser: true,
    hiddenByAdmin: false,
    updatedAt: serverTimestamp()
  };
  if (params.nextStatus) {
    threadUpdates.status = params.nextStatus;
  }
  if (params.issuedUserId) {
    threadUpdates.userId = sanitizeId(params.issuedUserId);
  }
  if (params.issuedUsername) {
    threadUpdates.status = 'issued';
    threadUpdates.issuedUsername = params.issuedUsername.trim().slice(0, 64);
    threadUpdates.username = normalizeUsername(params.issuedUsername).slice(0, 64);
  }

  try {
    await updateDoc(doc(db, 'id_chats', cleanChatId), threadUpdates);
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `id_chats/${cleanChatId}`);
  }
}

export async function fsAdminUpdateIdChatStatus(
  chatId: string,
  status: IdChatStatus
): Promise<{ success: boolean; error?: string }> {
  try {
    await updateDoc(doc(db, 'id_chats', sanitizeId(chatId)), {
      status,
      unreadByAdmin: false,
      updatedAt: serverTimestamp()
    });
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `id_chats/${chatId}`);
  }
}

export async function fsAdminDeleteIdChat(
  chatId: string
): Promise<{ success: boolean; error?: string }> {
  const cleanChatId = sanitizeId(chatId);
  if (!cleanChatId) return { success: false, error: 'Invalid chat ID' };

  try {
    // Soft-hide from Admin inbox ONLY so the user's full chat history is never deleted
    await updateDoc(doc(db, 'id_chats', cleanChatId), {
      hiddenByAdmin: true,
      unreadByAdmin: false,
      updatedAt: serverTimestamp()
    });
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `id_chats/${cleanChatId}`);
  }
}

// --- Redeem Codes ---

const REDEEM_CODE_RE = /^[A-Z0-9_-]{6,32}$/;

export function normalizeRedeemCode(raw: string): string {
  return (raw || '').trim().toUpperCase().replace(/\s+/g, '');
}

export function generateRedeemCodeString(prefix = 'APEX'): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const part1 = Array.from(bytes.slice(0, 4), b => alphabet[b % alphabet.length]).join('');
  const part2 = Array.from(bytes.slice(4, 8), b => alphabet[b % alphabet.length]).join('');
  const cleanPrefix = normalizeRedeemCode(prefix).replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'APEX';
  return `${cleanPrefix}-${part1}-${part2}`;
}

function mapRedeemCodeDoc(id: string, d: Record<string, unknown>): RedeemCode {
  return {
    id,
    code: String(d.code || id),
    coins: Number(d.coins || 0),
    maxUses: Number(d.maxUses || 1),
    usedCount: Number(d.usedCount || 0),
    active: d.active !== false,
    note: typeof d.note === 'string' && d.note ? d.note : undefined,
    createdBy: String(d.createdBy || 'admin'),
    expiresAt: d.expiresAt ? toIso(d.expiresAt) : null,
    lastRedeemedBy: typeof d.lastRedeemedBy === 'string' && d.lastRedeemedBy ? d.lastRedeemedBy : undefined,
    lastRedeemedAt: d.lastRedeemedAt ? toIso(d.lastRedeemedAt) : null,
    createdAt: toIso(d.createdAt),
    updatedAt: toIso(d.updatedAt)
  };
}

class RedeemFlowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RedeemFlowError';
  }
}

export async function fsCreateRedeemCode(params: {
  code: string;
  coins: number;
  maxUses?: number;
  note?: string;
  expiresAt?: string | null;
  adminUsername: string;
}): Promise<{ success: boolean; code?: string; error?: string }> {
  const normalized = normalizeRedeemCode(params.code);
  if (!REDEEM_CODE_RE.test(normalized)) {
    return {
      success: false,
      error: 'Code must be 6–32 characters using only letters, numbers, hyphens (-), or underscores (_).'
    };
  }
  const coins = Math.floor(Number(params.coins));
  if (!Number.isFinite(coins) || coins <= 0 || coins > 10000000) {
    return { success: false, error: 'Coin amount must be between 1 and 10,000,000.' };
  }
  const maxUses = Math.floor(Number(params.maxUses ?? 1));
  if (!Number.isFinite(maxUses) || maxUses < 1 || maxUses > 10000) {
    return { success: false, error: 'Max uses must be between 1 and 10,000.' };
  }

  let expiresTs: Timestamp | null = null;
  if (params.expiresAt) {
    const parsed = new Date(params.expiresAt);
    if (Number.isNaN(parsed.getTime())) {
      return { success: false, error: 'Invalid expiry date.' };
    }
    if (parsed.getTime() <= Date.now()) {
      return { success: false, error: 'Expiry date must be in the future.' };
    }
    expiresTs = Timestamp.fromDate(parsed);
  }

  const codeRef = doc(db, 'redeem_codes', normalized);
  try {
    const existingSnap = await getDoc(codeRef);
    if (existingSnap.exists()) {
      return { success: false, error: `Redeem code "${normalized}" already exists. Choose a different code.` };
    }

    const payload: Record<string, unknown> = {
      id: normalized,
      code: normalized,
      coins,
      maxUses,
      usedCount: 0,
      active: true,
      createdBy: (params.adminUsername || 'admin').trim().slice(0, 64),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    const cleanNote = (params.note || '').trim().slice(0, 240);
    if (cleanNote) {
      payload.note = cleanNote;
    }
    if (expiresTs) {
      payload.expiresAt = expiresTs;
    }

    await setDoc(codeRef, payload);
    return { success: true, code: normalized };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `redeem_codes/${normalized}`);
  }
}

export async function fsToggleRedeemCode(
  codeId: string,
  active: boolean
): Promise<{ success: boolean; error?: string }> {
  const normalized = normalizeRedeemCode(codeId);
  if (!REDEEM_CODE_RE.test(normalized)) {
    return { success: false, error: 'Invalid redeem code ID' };
  }
  try {
    await updateDoc(doc(db, 'redeem_codes', normalized), {
      active: Boolean(active),
      updatedAt: serverTimestamp()
    });
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `redeem_codes/${normalized}`);
  }
}

export async function fsDeleteRedeemCode(
  codeId: string
): Promise<{ success: boolean; error?: string }> {
  const normalized = normalizeRedeemCode(codeId);
  if (!REDEEM_CODE_RE.test(normalized)) {
    return { success: false, error: 'Invalid redeem code ID' };
  }
  try {
    const claimsSnap = await getDocs(collection(db, 'redeem_codes', normalized, 'claims'));
    if (!claimsSnap.empty) {
      const batch = writeBatch(db);
      claimsSnap.docs.forEach(d => batch.delete(d.ref));
      batch.delete(doc(db, 'redeem_codes', normalized));
      await batch.commit();
    } else {
      await deleteDoc(doc(db, 'redeem_codes', normalized));
    }
    return { success: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `redeem_codes/${normalized}`);
  }
}

export async function fsRedeemCode(
  authUid: string,
  user: User,
  rawCode: string
): Promise<{
  success: boolean;
  coinsAdded?: number;
  newBalance?: number;
  code?: string;
  error?: string;
}> {
  const normalized = normalizeRedeemCode(rawCode);
  if (!REDEEM_CODE_RE.test(normalized)) {
    return {
      success: false,
      error: 'Invalid redeem code. Please check the code from Admin and try again.'
    };
  }

  const codeRef = doc(db, 'redeem_codes', normalized);
  const claimRef = doc(db, 'redeem_codes', normalized, 'claims', authUid);
  const userRef = doc(db, 'users', user.id);

  try {
    const result = await runTransaction(db, async tx => {
      const [codeSnap, claimSnap, userSnap] = await Promise.all([
        tx.get(codeRef),
        tx.get(claimRef),
        tx.get(userRef)
      ]);

      if (!codeSnap.exists()) {
        throw new RedeemFlowError('Redeem code not found. Please check the code and try again.');
      }
      if (claimSnap.exists()) {
        throw new RedeemFlowError('You have already redeemed this code.');
      }
      if (!userSnap.exists()) {
        throw new RedeemFlowError('User wallet not found.');
      }

      const codeData = codeSnap.data();
      const userData = userSnap.data();

      if (userData.status !== 'active') {
        throw new RedeemFlowError('Your account is currently suspended.');
      }
      if (codeData.active !== true) {
        throw new RedeemFlowError('This redeem code has been disabled.');
      }
      if (codeData.expiresAt) {
        const expIso = toIso(codeData.expiresAt);
        if (new Date(expIso).getTime() <= Date.now()) {
          throw new RedeemFlowError('This redeem code has expired.');
        }
      }

      const usedCount = Number(codeData.usedCount || 0);
      const maxUses = Number(codeData.maxUses || 1);
      if (usedCount >= maxUses) {
        throw new RedeemFlowError('This redeem code has already been used.');
      }

      const coinsToAdd = Number(codeData.coins || 0);
      if (!Number.isFinite(coinsToAdd) || coinsToAdd <= 0) {
        throw new RedeemFlowError('Invalid redeem code value.');
      }

      const balanceBefore = Number(userData.coins || 0);
      const balanceAfter = balanceBefore + coinsToAdd;
      const txId = `tx_rdm_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
      const txRef = doc(db, 'transactions', txId);
      const noteText = typeof codeData.note === 'string' && codeData.note.trim() ? ` — ${codeData.note.trim()}` : '';

      tx.set(claimRef, {
        id: authUid,
        codeId: normalized,
        userId: user.id,
        ownerUid: authUid,
        username: user.username.slice(0, 64),
        coins: coinsToAdd,
        createdAt: serverTimestamp()
      });

      tx.update(codeRef, {
        usedCount: usedCount + 1,
        lastRedeemedBy: user.username.slice(0, 64),
        lastRedeemedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      tx.update(userRef, {
        coins: balanceAfter,
        lastRedeemCodeId: normalized,
        updatedAt: serverTimestamp()
      });

      tx.set(txRef, {
        id: txId,
        userId: user.id,
        ownerUid: authUid,
        username: user.username.slice(0, 64),
        type: 'deposit',
        amount: coinsToAdd,
        balanceBefore,
        balanceAfter,
        status: 'completed',
        description: `Redeem code ${normalized} applied${noteText}`.slice(0, 300),
        referenceId: normalized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      return { coinsAdded: coinsToAdd, newBalance: balanceAfter };
    });

    return {
      success: true,
      coinsAdded: result.coinsAdded,
      newBalance: result.newBalance,
      code: normalized
    };
  } catch (err) {
    if (err instanceof RedeemFlowError) {
      return { success: false, error: err.message };
    }
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
      return {
        success: false,
        error: 'This redeem code is invalid, expired, or has already been redeemed.'
      };
    }
    handleFirestoreError(err, OperationType.WRITE, `redeem_codes/${normalized}`);
  }
}


