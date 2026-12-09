import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { Prediction } from '../../types';
import { useApp } from '../../context/AppContext';
import {
  X,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Coins,
  ArrowRight,
  Clock,
  Trophy,
  Film,
  ShieldCheck,
  Activity
} from 'lucide-react';
import confetti from 'canvas-confetti';
import {
  isClosingTimePassed,
  isMarketBettingOpen,
  formatCountdownToClose
} from '../../utils/marketTiming';

interface BetSlipModalProps {
  prediction: Prediction | null;
  initialChoice: 'YES' | 'NO';
  onClose: () => void;
  onSuccessViewHistory: () => void;
  onOpenDeposit: () => void;
}

export const BetSlipModal: React.FC<BetSlipModalProps> = ({
  prediction,
  initialChoice,
  onClose,
  onSuccessViewHistory,
  onOpenDeposit
}) => {
  const { currentUser, placeBet, nowMs } = useApp();
  const [choice, setChoice] = useState<'YES' | 'NO'>(initialChoice);
  const [amount, setAmount] = useState<number>(500);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [liveNowMs, setLiveNowMs] = useState<number>(() => Date.now());
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [successData, setSuccessData] = useState<{
    betId: string;
    payout: number;
    amount: number;
    lockedOdds: number;
  } | null>(null);

  useEffect(() => {
    setChoice(initialChoice);
    if (prediction) {
      setAmount(Math.max(prediction.minBet, 500));
    }
    setErrorMsg('');
    setSuccessData(null);
    setIsSubmitting(false);
    setLiveNowMs(Date.now());
  }, [prediction?.id, initialChoice]);

  useEffect(() => {
    if (!prediction || successData) return;
    const timer = window.setInterval(() => {
      setLiveNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [prediction, successData]);

  if (!prediction) return null;

  const effectiveNowMs = Math.max(nowMs, liveNowMs);
  const isExpired = isClosingTimePassed(prediction.closingTime, effectiveNowMs);
  const isBettingOpen = isMarketBettingOpen(prediction, effectiveNowMs);
  const isPausedOrClosed = !isBettingOpen;
  const countdownText = formatCountdownToClose(prediction.closingTime, effectiveNowMs);

  const odds = choice === 'YES' ? prediction.yesOdds : prediction.noOdds;
  const potentialWinnings = Math.round(amount * odds);
  const potentialProfit = Math.round(potentialWinnings - amount);
  const userCoins = currentUser ? currentUser.coins : 0;
  const isInsufficient = userCoins < amount;
  const totalPool = prediction.totalYesVolume + prediction.totalNoVolume;
  const closeDate = new Date(prediction.closingTime);

  const handleQuickAdd = (added: number) => {
    setAmount(prev => Math.min(prediction.maxBet, prev + added));
    setErrorMsg('');
  };

  const handleSetMax = () => {
    const maxPossible = Math.min(prediction.maxBet, userCoins);
    setAmount(Math.max(prediction.minBet, maxPossible));
    setErrorMsg('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) {
      setErrorMsg('Please log in first to place predictions');
      return;
    }
    if (!isBettingOpen) {
      setErrorMsg(
        isExpired
          ? "Betting automatically paused because this market's closing date & time has passed."
          : 'Betting is currently paused for this market.'
      );
      return;
    }
    if (amount < prediction.minBet) {
      setErrorMsg(`Minimum prediction is ${prediction.minBet.toLocaleString()} coins`);
      return;
    }
    if (amount > prediction.maxBet) {
      setErrorMsg(`Maximum prediction is ${prediction.maxBet.toLocaleString()} coins`);
      return;
    }
    if (isInsufficient) {
      setErrorMsg(`Insufficient coins! You need ${amount} coins but only have ${userCoins}`);
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');
    try {
      const res = await placeBet(prediction.id, choice, amount);
      if (!res.success) {
        setErrorMsg(res.error || 'Failed to place prediction');
        return;
      }

      try {
        confetti({
          particleCount: 80,
          spread: 60,
          origin: { y: 0.6 }
        });
      } catch {
        // Ignore if confetti fails
      }

      setSuccessData({
        betId: res.betId || '',
        payout: res.lockedPayout ?? potentialWinnings,
        amount,
        lockedOdds: res.lockedOdds ?? odds
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/80 backdrop-blur-sm"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 10 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-md bg-[#0a1116] border border-[#14e071]/35 rounded-2xl shadow-[0_24px_60px_-16px_rgba(0,0,0,0.9)] overflow-hidden flex flex-col max-h-[94dvh]"
        onClick={e => e.stopPropagation()}
      >
        {/* Compact Top Bar with Category & Live Badge */}
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-white/[0.07] bg-[#080e13] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {prediction.category === 'Movies' ? (
              <Film className="w-3.5 h-3.5 text-purple-400 shrink-0" />
            ) : prediction.category === 'Cricket' ? (
              <Trophy className="w-3.5 h-3.5 text-[#14e071] shrink-0" />
            ) : (
              <Activity className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            )}
            <span className="font-bold text-xs text-slate-200 truncate">
              {prediction.subtitle || prediction.category}
            </span>
            <span
              className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider shrink-0 ${
                isBettingOpen
                  ? 'bg-[#14e071]/20 text-[#14e071] border border-[#14e071]/35'
                  : 'bg-amber-400/20 text-amber-300 border border-amber-400/35'
              }`}
            >
              {isBettingOpen ? 'Live' : isExpired ? 'Auto-Paused' : 'Paused'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close bet slip"
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {successData ? (
          /* Confirmation Success State */
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="p-5 text-center space-y-3.5"
          >
            <motion.div
              initial={{ scale: 0.6, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 360, damping: 20 }}
              className="w-14 h-14 rounded-full bg-emerald-500/15 border-2 border-[#14e071]/50 text-[#14e071] mx-auto flex items-center justify-center"
            >
              <CheckCircle2 className="w-8 h-8" />
            </motion.div>

            <div>
              <h4 className="text-lg font-black text-white">Prediction Confirmed!</h4>
              <p className="text-xs text-slate-400 mt-0.5">
                Your prediction is locked in on the platform ledger.
              </p>
            </div>

            <div className="bg-[#060b0e] p-3.5 rounded-xl border border-white/[0.07] text-left space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-400 gap-2">
                <span>Market</span>
                <span className="font-semibold text-white truncate max-w-[210px]">
                  {prediction.title}
                </span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Your Pick</span>
                <span
                  className={`font-bold font-mono-numbers ${
                    choice === 'YES' ? 'text-[#14e071]' : 'text-rose-400'
                  }`}
                >
                  {choice} @ {successData.lockedOdds.toFixed(2)}x
                </span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Staked Coins</span>
                <span className="font-mono-numbers font-bold text-white">
                  {successData.amount.toLocaleString()}
                </span>
              </div>
              <div className="flex justify-between text-slate-300 pt-1.5 border-t border-white/[0.07]">
                <span className="font-semibold text-[#14e071]">Potential Return</span>
                <span className="font-mono-numbers font-black text-[#14e071] text-sm">
                  {successData.payout.toLocaleString()} coins
                </span>
              </div>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 font-semibold text-xs transition cursor-pointer"
              >
                Done
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSuccessViewHistory();
                }}
                className="flex-1 py-2.5 rounded-xl apex-glow-btn font-bold text-xs flex items-center justify-center gap-1 transition cursor-pointer"
              >
                View History
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </motion.div>
        ) : (
          <form onSubmit={handleSubmit} className="p-3.5 sm:p-4 space-y-2.5 overflow-y-auto">
            {/* Market Question */}
            <div className="space-y-0.5">
              <h4 className="font-black text-sm sm:text-[15px] text-white leading-snug line-clamp-2">
                {prediction.title}
              </h4>
              {prediction.description && (
                <p className="text-[11px] text-slate-400 leading-snug line-clamp-1" title={prediction.description}>
                  {prediction.description}
                </p>
              )}
            </div>

            {isPausedOrClosed && (
              <div className="px-2.5 py-2 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-300 text-[11px] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
                <span>
                  {isExpired
                    ? 'Closing time passed — new predictions are locked.'
                    : 'This market is currently paused by the administrator.'}
                </span>
              </div>
            )}

            {/* Compact Single-Row YES / NO Selector Buttons */}
            <div className="grid grid-cols-2 gap-2.5">
              <motion.button
                type="button"
                disabled={isPausedOrClosed}
                whileTap={{ scale: isPausedOrClosed ? 1 : 0.97 }}
                onClick={() => setChoice('YES')}
                className={`py-2.5 px-3 rounded-xl border font-bold flex items-center justify-between gap-2 transition ${
                  isPausedOrClosed ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                } ${
                  choice === 'YES'
                    ? 'border-[#14e071] bg-gradient-to-b from-emerald-950/85 to-emerald-950/40 text-white shadow-[0_0_20px_-8px_rgba(20,224,113,0.7)]'
                    : 'border-white/[0.08] bg-[#0e171e] text-slate-400 hover:border-emerald-500/40'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${choice === 'YES' ? 'text-[#14e071]' : 'text-slate-500'}`}
                  />
                  <span className="text-xs font-black tracking-wide uppercase">YES</span>
                </span>
                <span className="font-mono-numbers text-sm sm:text-base font-black text-white">
                  {prediction.yesOdds.toFixed(2)}x
                </span>
              </motion.button>

              <motion.button
                type="button"
                disabled={isPausedOrClosed}
                whileTap={{ scale: isPausedOrClosed ? 1 : 0.97 }}
                onClick={() => setChoice('NO')}
                className={`py-2.5 px-3 rounded-xl border font-bold flex items-center justify-between gap-2 transition ${
                  isPausedOrClosed ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                } ${
                  choice === 'NO'
                    ? 'border-rose-500 bg-gradient-to-b from-rose-950/85 to-rose-950/40 text-white shadow-[0_0_20px_-8px_rgba(244,63,94,0.65)]'
                    : 'border-white/[0.08] bg-[#0e171e] text-slate-400 hover:border-rose-500/40'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <XCircle
                    className={`w-4 h-4 shrink-0 ${choice === 'NO' ? 'text-rose-400' : 'text-slate-500'}`}
                  />
                  <span className="text-xs font-black tracking-wide uppercase">NO</span>
                </span>
                <span className="font-mono-numbers text-sm sm:text-base font-black text-white">
                  {prediction.noOdds.toFixed(2)}x
                </span>
              </motion.button>
            </div>

            {/* Single-Line Closes In & Total Pool Bar */}
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-[#070c10] border border-white/[0.07] text-[11px]">
              <div className="flex items-center gap-1.5 min-w-0">
                <Clock className={`w-3.5 h-3.5 shrink-0 ${isExpired ? 'text-amber-400' : 'text-[#14e071]'}`} />
                <span className={`font-mono-numbers font-semibold truncate ${isExpired ? 'text-amber-400' : 'text-slate-200'}`}>
                  {countdownText}
                </span>
                <span className="text-slate-500 hidden sm:inline">
                  ({closeDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0 border-l border-white/[0.08] pl-2.5">
                <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="font-mono-numbers font-bold text-amber-400">
                  {totalPool.toLocaleString()}
                </span>
              </div>
            </div>

            {/* Enter Amount & Single-Row Quick Chips (16px font prevents mobile auto-zoom) */}
            <div className="space-y-1.5">
              <div className="flex justify-between items-center text-[11px]">
                <label className="text-slate-300 font-semibold">
                  Stake ({prediction.minBet.toLocaleString()}–{prediction.maxBet.toLocaleString()})
                </label>
                <span className="text-slate-400 font-mono-numbers">
                  Bal: <strong className="text-[#14e071]">{userCoins.toLocaleString()}</strong>
                </span>
              </div>

              <div className="relative">
                <Coins className="w-4 h-4 text-amber-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="number"
                  inputMode="numeric"
                  disabled={isPausedOrClosed}
                  min={prediction.minBet}
                  max={prediction.maxBet}
                  value={amount || ''}
                  onChange={e => {
                    setAmount(Number(e.target.value));
                    setErrorMsg('');
                  }}
                  className="w-full bg-[#060b0e] border border-white/[0.14] focus:border-[#14e071] disabled:opacity-50 rounded-xl pl-9 pr-14 py-2 font-mono-numbers text-base font-bold text-white outline-none transition"
                  placeholder={String(prediction.minBet)}
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 font-bold text-[10px] uppercase">
                  Coins
                </span>
              </div>

              <div className="grid grid-cols-5 gap-1.5">
                {[
                  { val: 500, label: '+500' },
                  { val: 1000, label: '+1K' },
                  { val: 5000, label: '+5K' },
                  { val: 10000, label: '+10K' }
                ].map(item => (
                  <button
                    key={item.val}
                    type="button"
                    disabled={isPausedOrClosed}
                    onClick={() => handleQuickAdd(item.val)}
                    className="py-1.5 px-1 rounded-lg bg-[#111b22] hover:bg-[#16242d] disabled:opacity-50 disabled:cursor-not-allowed text-slate-200 text-[11px] font-mono-numbers font-semibold border border-white/[0.08] transition cursor-pointer text-center"
                  >
                    {item.label}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={isPausedOrClosed}
                  onClick={handleSetMax}
                  className="py-1.5 px-1 rounded-lg bg-[#111b22] hover:bg-emerald-500/15 disabled:opacity-50 disabled:cursor-not-allowed text-[#14e071] text-[11px] font-bold border border-emerald-500/30 transition cursor-pointer text-center"
                >
                  Max
                </button>
              </div>
            </div>

            {errorMsg && (
              <div className="px-2.5 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-[11px] flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {isInsufficient && (
              <div className="px-2.5 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-2 text-[11px] text-amber-300">
                <div className="flex items-center gap-1.5 min-w-0">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                  <span className="truncate">Low balance ({userCoins.toLocaleString()} coins)</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenDeposit();
                  }}
                  className="px-2.5 py-1 apex-glow-btn font-bold rounded-lg transition cursor-pointer shrink-0"
                >
                  Deposit
                </button>
              </div>
            )}

            {/* Potential Payout Row */}
            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#070c10] border border-white/[0.07] text-xs">
              <span className="text-slate-400">
                Return ({odds.toFixed(2)}x · +{potentialProfit > 0 ? potentialProfit.toLocaleString() : 0})
              </span>
              <span className="font-mono-numbers font-black text-[#14e071] text-sm">
                {potentialWinnings.toLocaleString()} coins
              </span>
            </div>

            {/* Primary CTA Button */}
            <motion.button
              type="submit"
              whileTap={{ scale: isPausedOrClosed ? 1 : 0.98 }}
              disabled={
                isSubmitting ||
                isPausedOrClosed ||
                isInsufficient ||
                amount < prediction.minBet ||
                amount > prediction.maxBet
              }
              className="w-full py-2.5 rounded-xl apex-glow-btn disabled:opacity-50 disabled:cursor-not-allowed font-black text-sm tracking-wide transition cursor-pointer"
            >
              {isSubmitting
                ? 'Placing Prediction...'
                : isPausedOrClosed
                  ? 'Betting Paused · Market Closed'
                  : `Place Prediction (${choice} · ${amount.toLocaleString()} Coins)`}
            </motion.button>

            <div className="flex items-center justify-center gap-1.5 text-[10px] text-slate-500">
              <ShieldCheck className="w-3 h-3 text-slate-400" />
              <span>100% Secure &amp; Instant Coin Settlement</span>
            </div>
          </form>
        )}
      </motion.div>
    </motion.div>
  );
};
