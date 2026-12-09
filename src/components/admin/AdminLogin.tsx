import React, { useState, useRef } from 'react';
import { motion } from 'motion/react';
import { useApp } from '../../context/AppContext';
import { ShieldCheck, AlertCircle, Crown, KeyRound, Eye, EyeOff, Mail, CheckCircle2 } from 'lucide-react';

interface AdminLoginProps {
  onGoToUserApp: () => void;
}

export const AdminLogin: React.FC<AdminLoginProps> = ({ onGoToUserApp }) => {
  const { loginAdminWithGoogle, loginAdminWithPin, sendAdminPinSetupEmail } = useApp();

  const [digits, setDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [showDigits, setShowDigits] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [isLoadingPin, setIsLoadingPin] = useState(false);
  const [isLoadingGoogle, setIsLoadingGoogle] = useState(false);
  const [isSendingSetupLink, setIsSendingSetupLink] = useState(false);

  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  const pinCode = digits.join('');
  const isBusy = isLoadingPin || isLoadingGoogle || isSendingSetupLink;

  const submitPin = async (code: string) => {
    if (code.length !== 6 || isBusy) return;
    setErrorMsg('');
    setInfoMsg('');
    setIsLoadingPin(true);
    const res = await loginAdminWithPin(code);
    setIsLoadingPin(false);
    if (!res.success) {
      setErrorMsg(res.error || 'Invalid 6-digit admin code');
    }
  };

  const handleDigitChange = (index: number, raw: string) => {
    const cleaned = raw.replace(/\D/g, '');
    setErrorMsg('');

    if (!cleaned) {
      const next = [...digits];
      next[index] = '';
      setDigits(next);
      return;
    }

    // Handle multi-digit paste or autofill
    if (cleaned.length > 1) {
      const next = [...digits];
      for (let i = 0; i < 6 && i < cleaned.length; i++) {
        next[i] = cleaned[i];
      }
      setDigits(next);
      const focusIdx = Math.min(cleaned.length, 5);
      inputRefs.current[focusIdx]?.focus();
      if (next.every(d => d !== '')) {
        void submitPin(next.join(''));
      }
      return;
    }

    const next = [...digits];
    next[index] = cleaned;
    setDigits(next);
    if (index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleDigitKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (digits[index]) {
        const next = [...digits];
        next[index] = '';
        setDigits(next);
      } else if (index > 0) {
        const next = [...digits];
        next[index - 1] = '';
        setDigits(next);
        inputRefs.current[index - 1]?.focus();
      }
      e.preventDefault();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    const next = ['', '', '', '', '', ''];
    for (let i = 0; i < pasted.length; i++) {
      next[i] = pasted[i];
    }
    setDigits(next);
    setErrorMsg('');
    inputRefs.current[Math.min(pasted.length, 5)]?.focus();
    if (pasted.length === 6) {
      void submitPin(pasted);
    }
  };

  const handlePinFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pinCode.length !== 6) {
      setErrorMsg('Enter all 6 digits of your Admin code');
      return;
    }
    await submitPin(pinCode);
  };

  const handleSendSetupLink = async () => {
    setErrorMsg('');
    setInfoMsg('');
    setIsSendingSetupLink(true);
    const res = await sendAdminPinSetupEmail();
    setIsSendingSetupLink(false);
    if (res.success) {
      setInfoMsg(
        'Setup link sent to your Admin email inbox! Open the email link, type any 6-digit number (for example 482910) as your new password and save, then come back here and enter those 6 digits above.'
      );
    } else {
      setErrorMsg(res.error || 'Could not send setup email. Please try again.');
    }
  };

  const handleGoogleAdminLogin = async () => {
    setErrorMsg('');
    setInfoMsg('');
    setIsLoadingGoogle(true);
    const res = await loginAdminWithGoogle();
    setIsLoadingGoogle(false);
    if (!res.success) {
      setErrorMsg(res.error || 'Invalid administrator credentials');
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-md space-y-6"
      >
        {/* Branding header */}
        <div className="text-center space-y-2">
          <motion.div
            initial={{ scale: 0.85, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ duration: 0.24, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
            className="w-14 h-14 rounded-2xl bg-gradient-to-br from-amber-400/20 to-amber-600/10 border border-amber-400/40 mx-auto flex items-center justify-center shadow-[0_10px_28px_-6px_rgba(245,158,11,0.45)]"
          >
            <Crown className="w-7 h-7 text-amber-400" />
          </motion.div>
          <h1 className="text-2xl font-black text-white tracking-tight">
            APEX <span className="text-amber-400">ADMIN</span>
          </h1>
          <p className="text-xs text-slate-400">Control · Manage · Grow</p>
        </div>

        {/* Login Box */}
        <div className="apex-card rounded-2xl p-6 sm:p-7 space-y-5 border-amber-500/25">
          <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
            <h2 className="font-bold text-sm text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#14e071]" />
              Administrator Sign In
            </h2>
            <span className="text-[11px] font-semibold text-amber-400">Verified Admin</span>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {infoMsg && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-xs flex items-start gap-2 leading-relaxed">
              <CheckCircle2 className="w-4 h-4 text-[#14e071] shrink-0 mt-0.5" />
              <span>{infoMsg}</span>
            </div>
          )}

          {/* 6-Digit Code Login (No Gmail popup needed) */}
          <form onSubmit={handlePinFormSubmit} className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-300">
                  6-Digit Admin Code
                </label>
                <button
                  type="button"
                  onClick={() => setShowDigits(prev => !prev)}
                  className="text-[11px] text-slate-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  {showDigits ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  <span>{showDigits ? 'Hide' : 'Show'}</span>
                </button>
              </div>

              <div className="grid grid-cols-6 gap-2">
                {digits.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={el => {
                      inputRefs.current[idx] = el;
                    }}
                    type={showDigits ? 'text' : 'password'}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    autoComplete="one-time-code"
                    aria-label={`Admin code digit ${idx + 1}`}
                    value={digit}
                    disabled={isBusy}
                    onChange={e => handleDigitChange(idx, e.target.value)}
                    onKeyDown={e => handleDigitKeyDown(idx, e)}
                    onPaste={handlePaste}
                    className="w-full h-12 text-center font-mono text-lg font-black bg-[#060b0e] border border-white/[0.12] focus:border-[#14e071] rounded-xl text-white outline-none transition"
                  />
                ))}
              </div>
            </div>

            <motion.button
              type="submit"
              whileTap={{ scale: 0.98 }}
              disabled={isBusy || pinCode.length !== 6}
              className="w-full py-3 rounded-xl apex-glow-btn disabled:opacity-50 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              <span>{isLoadingPin ? 'Verifying Code...' : 'Sign In with 6-Digit Code'}</span>
            </motion.button>
          </form>

          {/* One-click Email Setup Link when Google popup isn't working or code not set yet */}
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleSendSetupLink()}
            className="w-full py-2.5 px-3 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 disabled:opacity-50 text-amber-200 font-semibold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <Mail className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              {isSendingSetupLink
                ? 'Sending Setup Link...'
                : 'Create / Reset 6-Digit Code via Email Link'}
            </span>
          </button>

          {/* Divider */}
          <div className="relative flex items-center py-0.5">
            <div className="flex-grow border-t border-white/[0.08]" />
            <span className="px-3 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
              or
            </span>
            <div className="flex-grow border-t border-white/[0.08]" />
          </div>

          {/* Google Sign-In Option */}
          <motion.button
            type="button"
            whileTap={{ scale: 0.98 }}
            disabled={isBusy}
            onClick={handleGoogleAdminLogin}
            className="w-full py-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.12] hover:border-amber-400/45 disabled:opacity-60 text-white font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4 text-amber-400" />
            <span>{isLoadingGoogle ? 'Authenticating...' : 'Sign In with Google'}</span>
          </motion.button>
        </div>

        {/* Back link */}
        <div className="text-center">
          <button
            onClick={onGoToUserApp}
            className="text-xs text-slate-400 hover:text-[#14e071] transition inline-flex items-center gap-1 cursor-pointer"
          >
            ← Return to User Prediction App
          </button>
        </div>
      </motion.div>
    </div>
  );
};
