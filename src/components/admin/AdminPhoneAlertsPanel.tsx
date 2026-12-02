import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  generatePrivateNtfyTopic,
  fetchServerAdminNotificationStatus,
  sendTestAdminPhonePush,
  triggerLocalAdminChatAlert,
  type BrowserNotificationPermission
} from '../../utils/adminNotifications';
import {
  BellRing,
  Smartphone,
  Volume2,
  Copy,
  Check,
  RefreshCw,
  Send,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  X
} from 'lucide-react';

interface AdminPhoneAlertsPanelProps {
  onClose?: () => void;
}

export const AdminPhoneAlertsPanel: React.FC<AdminPhoneAlertsPanelProps> = ({ onClose }) => {
  const { adminNotifications, updateAdminNotifications } = useApp();

  const [enabled, setEnabled] = useState(adminNotifications.enabled);
  const [browserEnabled, setBrowserEnabled] = useState(adminNotifications.browserEnabled);
  const [soundEnabled, setSoundEnabled] = useState(adminNotifications.soundEnabled);
  const [ntfyEnabled, setNtfyEnabled] = useState(adminNotifications.ntfyEnabled);
  const [ntfyTopic, setNtfyTopic] = useState(adminNotifications.ntfyTopic);
  const [telegramEnabled, setTelegramEnabled] = useState(adminNotifications.telegramEnabled);
  const [telegramChatId, setTelegramChatId] = useState(adminNotifications.telegramChatId);
  const [telegramBotToken, setTelegramBotToken] = useState('');
  const [hasSavedTelegramToken, setHasSavedTelegramToken] = useState(false);
  const [showTelegramSection, setShowTelegramSection] = useState(adminNotifications.telegramEnabled);

  const [browserPerm, setBrowserPerm] = useState<BrowserNotificationPermission>(() =>
    getBrowserNotificationPermission()
  );
  const [copiedTopic, setCopiedTopic] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setEnabled(adminNotifications.enabled);
    setBrowserEnabled(adminNotifications.browserEnabled);
    setSoundEnabled(adminNotifications.soundEnabled);
    setNtfyEnabled(adminNotifications.ntfyEnabled);
    setNtfyTopic(adminNotifications.ntfyTopic);
    setTelegramEnabled(adminNotifications.telegramEnabled);
    setTelegramChatId(adminNotifications.telegramChatId);
    if (adminNotifications.telegramEnabled) {
      setShowTelegramSection(true);
    }
  }, [adminNotifications]);

  useEffect(() => {
    let active = true;
    void fetchServerAdminNotificationStatus().then(status => {
      if (active) {
        setHasSavedTelegramToken(status.hasTelegramToken);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleRequestBrowserPermission = async () => {
    setFeedback(null);
    const perm = await requestBrowserNotificationPermission();
    setBrowserPerm(perm);
    if (perm === 'granted') {
      setBrowserEnabled(true);
      setFeedback({
        type: 'success',
        text: 'Browser & mobile web notifications allowed on this device.'
      });
    } else if (perm === 'denied') {
      setFeedback({
        type: 'error',
        text: 'Notifications are blocked in your browser site settings. Allow notifications for this site in browser settings, or use the ntfy phone app below.'
      });
    }
  };

  const handleGenerateTopic = () => {
    const topic = generatePrivateNtfyTopic();
    setNtfyTopic(topic);
    setNtfyEnabled(true);
    setFeedback(null);
  };

  const handleCopyTopic = async () => {
    if (!ntfyTopic.trim()) return;
    try {
      await navigator.clipboard.writeText(ntfyTopic.trim());
      setCopiedTopic(true);
      window.setTimeout(() => setCopiedTopic(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setFeedback(null);

    const trimmedTopic = ntfyTopic.trim();
    if (ntfyEnabled && trimmedTopic.length < 6) {
      setFeedback({
        type: 'error',
        text: 'Generate or enter a private ntfy topic (at least 6 characters) before enabling lock-screen push.'
      });
      return;
    }

    const trimmedChatId = telegramChatId.trim();
    if (telegramEnabled && !trimmedChatId) {
      setFeedback({
        type: 'error',
        text: 'Enter your Telegram Chat ID to enable Telegram push notifications.'
      });
      return;
    }

    setSaving(true);
    const res = await updateAdminNotifications({
      enabled,
      browserEnabled,
      soundEnabled,
      ntfyEnabled,
      ntfyTopic: trimmedTopic,
      telegramEnabled,
      telegramChatId: trimmedChatId,
      telegramBotToken: telegramBotToken.trim() || undefined
    });
    setSaving(false);

    if (!res.success) {
      setFeedback({ type: 'error', text: res.error || 'Could not save notification settings' });
      return;
    }

    if (res.hasTelegramToken !== undefined) {
      setHasSavedTelegramToken(res.hasTelegramToken);
    }
    setTelegramBotToken('');
    setFeedback({
      type: 'success',
      text: 'Phone notification settings saved! Tap "Send Test Alert" to verify on your phone.'
    });
  };

  const handleSendTest = async () => {
    setFeedback(null);
    setTesting(true);

    // 1. Trigger local sound / vibration / browser alert right away
    await triggerLocalAdminChatAlert({
      chatId: 'test_chat_preview_0001',
      senderName: 'Test Player',
      messageText: 'Hi Admin! Phone notifications are working.',
      browserEnabled,
      soundEnabled
    });

    // 2. If lock-screen push channels are enabled, dispatch real server push
    const hasRemoteChannel =
      (ntfyEnabled && ntfyTopic.trim().length >= 6) ||
      (telegramEnabled && telegramChatId.trim().length >= 5 && (hasSavedTelegramToken || telegramBotToken.trim().length > 10));

    if (!hasRemoteChannel) {
      setTesting(false);
      setFeedback({
        type: 'success',
        text:
          browserPerm === 'granted' && browserEnabled
            ? 'Local browser alert & chime played! Enable ntfy Phone Push above to also get lock-screen alerts when your browser is closed.'
            : 'Alert chime played! Allow Browser Notifications or enable ntfy Phone Push above for lock-screen phone alerts.'
      });
      return;
    }

    const res = await sendTestAdminPhonePush({
      ntfyEnabled,
      ntfyTopic: ntfyTopic.trim(),
      telegramEnabled,
      telegramChatId: telegramChatId.trim(),
      telegramBotToken: telegramBotToken.trim() || undefined
    });
    setTesting(false);

    if (res.success && res.deliveredChannels && res.deliveredChannels.length > 0) {
      const channelLabel = res.deliveredChannels
        .map(c => (c === 'ntfy' ? 'ntfy Phone Push' : 'Telegram'))
        .join(' & ');
      setFeedback({
        type: 'success',
        text: `Test alert sent to your phone via ${channelLabel}! Check your phone notification tray.`
      });
    } else {
      setFeedback({
        type: 'error',
        text: res.error || res.errors?.[0] || 'Could not deliver test phone push'
      });
    }
  };

  return (
    <form
      onSubmit={handleSave}
      className="apex-card rounded-2xl border border-[#14e071]/25 bg-[#081016] p-5 space-y-5"
    >
      {/* Top Bar */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-white/[0.07]">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#14e071]/15 border border-[#14e071]/35 flex items-center justify-center shrink-0">
            <Smartphone className="w-5 h-5 text-[#14e071]" />
          </div>
          <div>
            <h2 className="text-sm font-black text-white flex items-center gap-2">
              Admin Phone Notifications for ID Chat
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Receive instant alerts on your phone whenever any user or visitor sends a message in ID Chat.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#0d161d] border border-white/[0.09] text-xs font-semibold text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={e => setEnabled(e.target.checked)}
              className="accent-[#14e071] w-3.5 h-3.5 cursor-pointer"
            />
            {enabled ? 'Alerts Active' : 'Alerts Paused'}
          </label>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] text-slate-400 hover:text-white transition cursor-pointer"
              aria-label="Close phone alerts setup"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Feedback */}
      {feedback && (
        <div
          className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/35 text-rose-300'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Channel 1: Lock-Screen Phone Push (ntfy.sh) */}
        <div className="rounded-xl bg-[#060b0f] border border-white/[0.08] p-4 space-y-3.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-black text-white flex items-center gap-1.5">
                <BellRing className="w-4 h-4 text-[#14e071]" />
                1. Phone Lock-Screen Push (Free ntfy App)
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Recommended — rings on your Android or iPhone even when the browser is completely closed.
              </p>
            </div>
            <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-200 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={ntfyEnabled}
                onChange={e => {
                  const next = e.target.checked;
                  setNtfyEnabled(next);
                  if (next && !ntfyTopic.trim()) {
                    setNtfyTopic(generatePrivateNtfyTopic());
                  }
                }}
                className="accent-[#14e071] w-4 h-4 cursor-pointer"
              />
              Enable
            </label>
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold text-slate-300">
              Your Private ntfy Topic Name
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={ntfyTopic}
                onChange={e => setNtfyTopic(e.target.value)}
                placeholder="e.g. apexpredict-admin-x7k9m2"
                maxLength={64}
                className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-[#0b1319] border border-white/[0.1] focus:border-[#14e071] text-xs font-mono text-white placeholder-slate-500 outline-none"
              />
              <button
                type="button"
                onClick={handleGenerateTopic}
                className="px-2.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-[11px] font-semibold text-slate-200 flex items-center gap-1 transition cursor-pointer shrink-0"
                title="Generate random private topic"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Generate
              </button>
              <button
                type="button"
                onClick={handleCopyTopic}
                disabled={!ntfyTopic.trim()}
                className="px-2.5 py-2 rounded-xl bg-[#14e071]/15 hover:bg-[#14e071]/25 disabled:opacity-40 border border-[#14e071]/35 text-[11px] font-bold text-[#14e071] flex items-center gap-1 transition cursor-pointer shrink-0"
              >
                {copiedTopic ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedTopic ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>

          <ol className="text-[11px] text-slate-400 space-y-1 bg-[#0b1319] border border-white/[0.06] rounded-xl p-3 list-decimal list-inside">
            <li>
              Install the free <span className="text-white font-semibold">ntfy</span> app on your phone (Play Store / App Store).
            </li>
            <li>
              Open <span className="text-white font-semibold">ntfy</span>, tap <span className="text-white font-semibold">+</span>, paste the topic above, and tap <span className="text-white font-semibold">Subscribe</span>.
            </li>
            <li>
              Tap <span className="text-[#14e071] font-semibold">Save Settings</span> below — every user ID Chat message will buzz your phone instantly!
            </li>
          </ol>
        </div>

        {/* Channel 2: Browser / Mobile Web Alerts & Sound */}
        <div className="rounded-xl bg-[#060b0f] border border-white/[0.08] p-4 flex flex-col justify-between gap-3.5">
          <div className="space-y-3.5">
            <div>
              <div className="text-xs font-black text-white flex items-center gap-1.5">
                <Volume2 className="w-4 h-4 text-[#14e071]" />
                2. Browser Alerts, Sound &amp; Vibration
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Instant chime, vibration, and system notification whenever Admin Portal is open in Chrome or Safari.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[#0b1319] border border-white/[0.07]">
              <div className="text-[11px]">
                <span className="text-slate-400">This device permission: </span>
                <span
                  className={`font-bold ${
                    browserPerm === 'granted'
                      ? 'text-[#14e071]'
                      : browserPerm === 'denied'
                        ? 'text-rose-400'
                        : 'text-amber-300'
                  }`}
                >
                  {browserPerm === 'granted'
                    ? 'Allowed'
                    : browserPerm === 'denied'
                      ? 'Blocked in Browser'
                      : browserPerm === 'unsupported'
                        ? 'Not Supported'
                        : 'Not Enabled Yet'}
                </span>
              </div>

              {browserPerm !== 'granted' && browserPerm !== 'unsupported' && (
                <button
                  type="button"
                  onClick={handleRequestBrowserPermission}
                  className="px-3 py-1.5 rounded-lg bg-[#14e071] hover:bg-[#19f07c] text-[#04130b] text-[11px] font-black transition cursor-pointer"
                >
                  Allow Phone / Browser Alerts
                </button>
              )}
            </div>

            <div className="space-y-2">
              <label className="flex items-center justify-between p-2.5 rounded-xl bg-[#0b1319] border border-white/[0.06] cursor-pointer">
                <span className="text-xs text-slate-200 font-medium">
                  Show Mobile / Desktop Notification Banner
                </span>
                <input
                  type="checkbox"
                  checked={browserEnabled}
                  onChange={e => setBrowserEnabled(e.target.checked)}
                  className="accent-[#14e071] w-4 h-4 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between p-2.5 rounded-xl bg-[#0b1319] border border-white/[0.06] cursor-pointer">
                <span className="text-xs text-slate-200 font-medium">
                  Play Alert Chime &amp; Vibrate Phone
                </span>
                <input
                  type="checkbox"
                  checked={soundEnabled}
                  onChange={e => setSoundEnabled(e.target.checked)}
                  className="accent-[#14e071] w-4 h-4 cursor-pointer"
                />
              </label>
            </div>
          </div>

          {/* Optional Telegram Accordion */}
          <div className="border-t border-white/[0.07] pt-3">
            <button
              type="button"
              onClick={() => setShowTelegramSection(prev => !prev)}
              className="w-full flex items-center justify-between text-[11px] font-bold text-slate-300 hover:text-white transition cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
                Optional: Telegram Bot Push {telegramEnabled ? '(Enabled)' : ''}
              </span>
              {showTelegramSection ? (
                <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              )}
            </button>

            {showTelegramSection && (
              <div className="mt-3 space-y-2.5">
                <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={telegramEnabled}
                    onChange={e => setTelegramEnabled(e.target.checked)}
                    className="accent-[#14e071] w-3.5 h-3.5 cursor-pointer"
                  />
                  Send ID Chat alerts to my Telegram
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-400 mb-1">
                      Bot Token {hasSavedTelegramToken ? '(Saved on server)' : '(from @BotFather)'}
                    </label>
                    <input
                      type="password"
                      value={telegramBotToken}
                      onChange={e => setTelegramBotToken(e.target.value)}
                      placeholder={hasSavedTelegramToken ? '•••••••• (leave blank to keep)' : '123456789:AA...'}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#0b1319] border border-white/[0.1] focus:border-[#14e071] text-xs text-white placeholder-slate-500 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-400 mb-1">
                      Telegram Chat ID (from @userinfobot)
                    </label>
                    <input
                      type="text"
                      value={telegramChatId}
                      onChange={e => setTelegramChatId(e.target.value)}
                      placeholder="e.g. 987654321"
                      maxLength={20}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#0b1319] border border-white/[0.1] focus:border-[#14e071] text-xs font-mono text-white placeholder-slate-500 outline-none"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.07]">
        <p className="text-[11px] text-slate-500">
          Your private push topic and bot credentials are stored securely for Admin access only.
        </p>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleSendTest}
            disabled={testing || saving}
            className="px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-50 border border-white/[0.1] text-xs font-bold text-white flex items-center gap-1.5 transition cursor-pointer"
          >
            <Send className="w-3.5 h-3.5 text-[#14e071]" />
            {testing ? 'Sending Test...' : 'Send Test Alert'}
          </button>

          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-xl bg-[#14e071] hover:bg-[#19f07c] disabled:opacity-50 text-[#04130b] text-xs font-black transition cursor-pointer shadow-[0_8px_20px_-6px_rgba(20,224,113,0.6)]"
          >
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </div>
    </form>
  );
};
