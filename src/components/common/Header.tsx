import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { PWAInstallButton } from './PWAInstallButton';
import {
  Coins,
  ShieldCheck,
  LogOut,
  KeyRound,
  Layers,
  Plus,
  ArrowDownUp,
  ChevronDown,
  TrendingUp,
  Crown,
  X,
  CheckCircle2,
  AlertTriangle,
  Eye,
  EyeOff,
  Trash2,
  User as UserIcon,
  LayoutDashboard,
  MessageSquareText,
  ArrowUpRight
} from 'lucide-react';

interface HeaderProps {
  onOpenDeposit?: () => void;
  onOpenWithdraw?: () => void;
  onOpenWithdrawalHistory?: () => void;
  onOpenProfile?: () => void;
  onOpenChat?: () => void;
  onOpenBetBuilder?: () => void;
  hasUnreadChat?: boolean;
  currentTab: string;
  setCurrentTab: (tab: string) => void;
}

export const Header: React.FC<HeaderProps> = ({
  onOpenDeposit,
  onOpenWithdrawalHistory,
  onOpenProfile,
  onOpenChat,
  onOpenBetBuilder,
  hasUnreadChat,
  currentTab,
  setCurrentTab
}) => {
  const {
    activePortal,
    setActivePortal,
    currentUser,
    adminUser,
    adminHasPinCode,
    setAdminPinCode,
    removeAdminPinCode,
    logout,
    deposits,
    withdrawals,
    idChats,
    builderSelections
  } = useApp();

  const [showUserDropdown, setShowUserDropdown] = useState(false);
  const [showPinModal, setShowPinModal] = useState(false);
  const [currPin, setCurrPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPinText, setShowPinText] = useState(false);
  const [pinSaving, setPinSaving] = useState(false);
  const [pinError, setPinError] = useState('');
  const [pinSuccess, setPinSuccess] = useState('');

  const pendingRequestsCount =
    deposits.filter(d => d.status === 'pending').length +
    withdrawals.filter(w => w.status === 'pending' || w.status === 'processing').length;
  const unreadIdChatsCount = idChats.filter(c => c.unreadByAdmin).length;

  const handleOpenPinModal = () => {
    setCurrPin('');
    setNewPin('');
    setConfirmPin('');
    setPinError('');
    setPinSuccess('');
    setShowPinModal(true);
  };

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError('');
    setPinSuccess('');

    if (!/^\d{6}$/.test(newPin)) {
      setPinError('Enter exactly 6 digits (0-9)');
      return;
    }
    if (newPin !== confirmPin) {
      setPinError('Both 6-digit codes must match');
      return;
    }

    setPinSaving(true);
    const res = await setAdminPinCode(newPin, currPin || undefined);
    setPinSaving(false);
    if (res.success) {
      setPinSuccess('6-digit Admin code saved! You can now log in without Gmail using this code.');
      setCurrPin('');
      setNewPin('');
      setConfirmPin('');
      setTimeout(() => {
        setShowPinModal(false);
        setPinSuccess('');
      }, 2000);
    } else {
      setPinError(res.error || 'Failed to save 6-digit code');
    }
  };

  const handleRemovePin = async () => {
    setPinError('');
    setPinSuccess('');
    setPinSaving(true);
    const res = await removeAdminPinCode();
    setPinSaving(false);
    if (res.success) {
      setPinSuccess('6-digit Admin code removed. Admin login is now Google-only.');
      setTimeout(() => {
        setShowPinModal(false);
        setPinSuccess('');
      }, 1800);
    } else {
      setPinError(res.error || 'Failed to remove 6-digit code');
    }
  };

  const isAdminPortal = activePortal === 'admin';

  return (
    <>
      <header className="sticky top-0 z-40 bg-[#080e13]/95 backdrop-blur-md border-b border-white/[0.07] text-slate-100">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16 gap-4">
            {/* Zone 1: Brand Identity */}
            <div className="flex items-center gap-5 shrink-0">
              <button
                type="button"
                onClick={() => setCurrentTab(isAdminPortal ? 'dashboard' : 'dashboard')}
                className="flex items-center gap-2.5 cursor-pointer group text-left"
              >
                {isAdminPortal ? (
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400/20 to-amber-600/10 border border-amber-400/40 flex items-center justify-center shadow-[0_0_20px_-6px_rgba(245,158,11,0.5)] group-hover:scale-105 transition">
                    <Crown className="w-5 h-5 text-amber-400" />
                  </div>
                ) : (
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#16f27b] to-[#0bb55a] flex items-center justify-center shadow-[0_0_20px_-4px_rgba(20,224,113,0.65)] group-hover:scale-105 transition">
                    <TrendingUp className="w-5 h-5 text-[#04130b] stroke-[2.5]" />
                  </div>
                )}

                <div className="whitespace-nowrap">
                  <div className="flex items-center gap-1 text-base sm:text-lg tracking-tight leading-none">
                    <span className="font-black text-white">APEX</span>
                    <span className={`font-black ${isAdminPortal ? 'text-amber-400' : 'text-[#14e071]'}`}>
                      {isAdminPortal ? 'ADMIN' : 'PREDICT'}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5 tracking-wide">
                    {isAdminPortal ? 'Control · Manage · Grow' : 'Predict · Play · Win'}
                  </div>
                </div>
              </button>

              {/* Portal Toggle Pill (visible when logged in as Admin) */}
              {adminUser && (
                <div className="hidden md:flex bg-[#0c141a] p-1 rounded-xl border border-white/[0.08]">
                  <button
                    onClick={() => {
                      setActivePortal('user');
                      setCurrentTab('dashboard');
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition cursor-pointer ${
                      activePortal === 'user'
                        ? 'bg-[#14e071] text-[#04130b] font-bold shadow-sm'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    User App
                  </button>
                  <button
                    onClick={() => {
                      setActivePortal('admin');
                      setCurrentTab('dashboard');
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition cursor-pointer ${
                      activePortal === 'admin'
                        ? 'bg-emerald-500/20 text-[#14e071] border border-emerald-500/35'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Admin Portal
                    {pendingRequestsCount > 0 && (
                      <span className="bg-amber-500 text-slate-950 text-[10px] px-1.5 py-0.2 rounded-full font-bold">
                        {pendingRequestsCount}
                      </span>
                    )}
                  </button>
                </div>
              )}
            </div>

            {/* Zone 2: Desktop User Navigation Links */}
            {activePortal === 'user' && currentUser && (
              <nav className="hidden lg:flex items-center gap-1">
                {[
                  { id: 'dashboard', label: 'Dashboard' },
                  { id: 'predictions', label: 'Markets' },
                  { id: 'history', label: 'Bet Results' },
                  { id: 'wallet', label: 'Wallet & Withdrawals' }
                ].map(item => (
                  <button
                    key={item.id}
                    onClick={() => setCurrentTab(item.id)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                      currentTab === item.id
                        ? 'text-[#14e071] bg-emerald-500/10 border border-emerald-500/25'
                        : 'text-slate-300 hover:text-white hover:bg-white/[0.04]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </nav>
            )}

            {/* Zone 3: Right Action Area */}
            <div className="flex items-center gap-2.5 shrink-0">
              <PWAInstallButton variant="header" />
              {activePortal === 'user' && currentUser && (
                <>
                  {builderSelections.length > 0 && onOpenBetBuilder && (
                    <button
                      type="button"
                      onClick={onOpenBetBuilder}
                      className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-[#14e071]/45 text-[#14e071] text-xs font-bold whitespace-nowrap shrink-0 transition cursor-pointer"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>Builder ({builderSelections.length})</span>
                      <span className="font-mono-numbers text-white">
                        {Number(
                          Math.min(
                            100000,
                            builderSelections.reduce(
                              (acc, s) =>
                                acc * (s.choice === 'YES' ? s.prediction.yesOdds : s.prediction.noOdds),
                              1
                            )
                          ).toFixed(2)
                        )}
                        x
                      </span>
                    </button>
                  )}
                  {/* Balance Pill */}
                  <button
                    type="button"
                    onClick={() => setCurrentTab('wallet')}
                    className="cursor-pointer bg-[#0d161d] border border-emerald-500/25 hover:border-[#14e071]/60 px-2.5 sm:px-3 py-1.5 rounded-xl flex items-center gap-2 transition"
                  >
                    <div className="w-6 h-6 rounded-full bg-amber-400/15 border border-amber-400/35 flex items-center justify-center">
                      <Coins className="w-3.5 h-3.5 text-amber-400" />
                    </div>
                    <div className="flex flex-col text-left">
                      <span className="text-[10px] text-slate-400 leading-none">Balance</span>
                      <span className="font-mono-numbers font-bold text-xs sm:text-sm text-white leading-tight">
                        {currentUser.coins.toLocaleString()}
                      </span>
                    </div>
                  </button>

                  {/* + Deposit CTA */}
                  <button
                    onClick={onOpenDeposit}
                    className="hidden sm:flex items-center gap-1.5 px-3.5 py-2 rounded-xl apex-glow-btn font-bold text-xs whitespace-nowrap shrink-0 transition cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                    Deposit
                  </button>

                  {/* Chat with Admin CTA (visible on mobile & desktop for logged-in users) */}
                  {onOpenChat && (
                    <button
                      type="button"
                      onClick={onOpenChat}
                      title="Chat with Admin"
                      className="relative flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-[#14e071]/35 text-[#14e071] font-bold text-xs whitespace-nowrap shrink-0 transition cursor-pointer"
                    >
                      <MessageSquareText className="w-4 h-4" />
                      <span className="hidden md:inline">Chat Admin</span>
                      {hasUnreadChat && (
                        <span className="px-1.5 py-0.2 rounded-full bg-[#14e071] text-[#04130b] text-[9px] font-black uppercase">
                          New
                        </span>
                      )}
                    </button>
                  )}

                  {/* User Profile Dropdown */}
                  <div className="relative">
                    <button
                      onClick={() => setShowUserDropdown(!showUserDropdown)}
                      className="flex items-center gap-2 p-1.5 rounded-xl bg-[#0d161d] hover:bg-[#13202a] border border-white/[0.08] transition cursor-pointer"
                    >
                      <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-[#14e071] flex items-center justify-center font-bold text-xs border border-emerald-500/30">
                        {currentUser.username.substring(0, 2).toUpperCase()}
                      </div>
                      <span className="hidden md:inline text-xs font-semibold text-slate-200 max-w-[110px] truncate">
                        {currentUser.username}
                      </span>
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                    </button>

                    {showUserDropdown && (
                      <div className="absolute right-0 mt-2 w-56 bg-[#0d151b] border border-white/[0.1] rounded-2xl shadow-2xl p-2 z-50">
                        <div className="px-3 py-2 border-b border-white/[0.07]">
                          <div className="font-bold text-sm text-white truncate">{currentUser.fullName}</div>
                          <div className="text-xs text-slate-400 truncate">@{currentUser.username}</div>
                          <div className="mt-1.5 flex items-center justify-between text-xs font-mono-numbers text-[#14e071] bg-[#070d11] px-2.5 py-1.5 rounded-lg border border-white/[0.06]">
                            <span>Coins</span>
                            <span className="font-bold">{currentUser.coins.toLocaleString()}</span>
                          </div>
                        </div>

                        <div className="py-1 space-y-0.5">
                          <button
                            onClick={() => {
                              setCurrentTab('dashboard');
                              setShowUserDropdown(false);
                            }}
                            className="w-full text-left px-3 py-2 text-xs text-slate-300 hover:bg-white/[0.05] rounded-lg flex items-center gap-2 cursor-pointer"
                          >
                            <LayoutDashboard className="w-4 h-4 text-[#14e071]" />
                            Dashboard
                          </button>
                          <button
                            onClick={() => {
                              setCurrentTab('history');
                              setShowUserDropdown(false);
                            }}
                            className="w-full text-left px-3 py-2 text-xs text-slate-300 hover:bg-white/[0.05] rounded-lg flex items-center gap-2 cursor-pointer"
                          >
                            <ArrowDownUp className="w-4 h-4 text-slate-400" />
                            Bet Results &amp; History
                          </button>
                          <button
                            onClick={() => {
                              if (onOpenWithdrawalHistory) {
                                onOpenWithdrawalHistory();
                              } else {
                                setCurrentTab('wallet');
                              }
                              setShowUserDropdown(false);
                            }}
                            className="w-full text-left px-3 py-2 text-xs text-slate-300 hover:bg-white/[0.05] rounded-lg flex items-center gap-2 cursor-pointer"
                          >
                            <ArrowUpRight className="w-4 h-4 text-purple-400" />
                            Withdrawal History &amp; Proof
                          </button>
                          <button
                            onClick={() => {
                              setCurrentTab('wallet');
                              setShowUserDropdown(false);
                            }}
                            className="w-full text-left px-3 py-2 text-xs text-slate-300 hover:bg-white/[0.05] rounded-lg flex items-center gap-2 cursor-pointer"
                          >
                            <Coins className="w-4 h-4 text-amber-400" />
                            Wallet &amp; Transactions
                          </button>
                          <button
                            onClick={() => {
                              onOpenProfile?.();
                              setShowUserDropdown(false);
                            }}
                            className="w-full text-left px-3 py-2 text-xs text-slate-300 hover:bg-white/[0.05] rounded-lg flex items-center gap-2 cursor-pointer"
                          >
                            <UserIcon className="w-4 h-4 text-slate-400" />
                            Profile & Password
                          </button>
                          <PWAInstallButton
                            variant="menu"
                            onAfterClick={() => setShowUserDropdown(false)}
                          />
                        </div>

                        <div className="pt-1 border-t border-white/[0.07]">
                          <button
                            onClick={() => {
                              logout();
                              setShowUserDropdown(false);
                            }}
                            className="w-full text-left px-3 py-2 text-xs text-rose-400 hover:bg-rose-500/10 rounded-lg flex items-center gap-2 cursor-pointer"
                          >
                            <LogOut className="w-4 h-4" />
                            Log Out
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}

              {activePortal === 'admin' && adminUser && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleOpenPinModal}
                    title={adminHasPinCode ? 'Manage 6-Digit Admin Login Code' : 'Set 6-Digit Admin Login Code'}
                    className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                      adminHasPinCode
                        ? 'bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-500/30 text-[#14e071]'
                        : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/40 text-amber-300'
                    }`}
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>{adminHasPinCode ? '6-Digit Code' : 'Set 6-Digit Code'}</span>
                  </button>
                  <button
                    onClick={logout}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#0d161d] hover:bg-rose-500/15 text-slate-300 hover:text-rose-400 text-xs font-semibold border border-white/[0.08] whitespace-nowrap shrink-0 transition cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Logout</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Mobile & Tablet Navigation Bar for Admin */}
          {activePortal === 'admin' && adminUser && (
            <div className="lg:hidden flex items-center gap-1.5 overflow-x-auto pb-2.5 pt-0.5 no-scrollbar">
              {[
                { id: 'dashboard', label: 'Dashboard' },
                { id: 'users', label: 'Users' },
                { id: 'predictions', label: 'Markets' },
                { id: 'coins', label: 'Coins' },
                {
                  id: 'requests',
                  label: pendingRequestsCount > 0 ? `Deposits/Withdraw (${pendingRequestsCount})` : 'Deposits/Withdraw'
                },
                {
                  id: 'id_chats',
                  label: unreadIdChatsCount > 0 ? `ID Chat (${unreadIdChatsCount})` : 'ID Chat'
                },
                { id: 'gateway', label: 'Gateway' },
                { id: 'audit', label: 'Audit' }
              ].map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setCurrentTab(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                    currentTab === tab.id
                      ? 'bg-emerald-500/20 text-[#14e071] border border-emerald-500/35'
                      : 'bg-[#0d161d] text-slate-300 hover:text-white border border-white/[0.06]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </header>

      {/* Admin 6-Digit Login Code Modal */}
      {showPinModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-md bg-[#0d151b] border border-white/[0.1] rounded-2xl shadow-2xl overflow-hidden text-xs">
            <div className="p-5 border-b border-white/[0.08] flex items-center justify-between bg-[#080e13]">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#14e071]" />
                <h3 className="font-bold text-sm text-white">Admin 6-Digit Login Code</h3>
              </div>
              <button
                onClick={() => setShowPinModal(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-white/[0.06] transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handlePinSubmit} className="p-5 space-y-4">
              <div
                className={`p-3 rounded-xl border text-[11px] leading-relaxed ${
                  adminHasPinCode
                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                    : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                }`}
              >
                {adminHasPinCode ? (
                  <span>
                    <strong className="text-[#14e071]">6-Digit Code Active.</strong> You can sign in to the Admin Portal on any device using only your 6-digit code—no Gmail needed.
                  </span>
                ) : (
                  <span>
                    <strong className="text-amber-300">Set Your 6-Digit Code:</strong> Choose any 6 numbers so you can log into Admin anytime without Gmail.
                  </span>
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowPinText(prev => !prev)}
                  className="text-[11px] text-slate-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  {showPinText ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  <span>{showPinText ? 'Hide digits' : 'Show digits'}</span>
                </button>
              </div>

              {adminHasPinCode && (
                <div className="space-y-1">
                  <label className="text-slate-300 font-semibold block">
                    Current 6-Digit Code <span className="text-slate-500 font-normal">(optional if signed in with Google)</span>
                  </label>
                  <input
                    type={showPinText ? 'text' : 'password'}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    value={currPin}
                    onChange={e => setCurrPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="••••••"
                    className="w-full bg-[#070c10] border border-white/[0.1] focus:border-[#14e071] rounded-xl px-3.5 py-2.5 text-white font-mono text-base tracking-[0.4em] text-center outline-none"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label className="text-slate-300 font-semibold block">
                  {adminHasPinCode ? 'New 6-Digit Code' : 'Choose 6-Digit Code'}
                </label>
                <input
                  type={showPinText ? 'text' : 'password'}
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  value={newPin}
                  onChange={e => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Enter 6 digits"
                  className="w-full bg-[#070c10] border border-white/[0.1] focus:border-[#14e071] rounded-xl px-3.5 py-2.5 text-white font-mono text-base tracking-[0.4em] text-center outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-slate-300 font-semibold block">Confirm 6-Digit Code</label>
                <input
                  type={showPinText ? 'text' : 'password'}
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  value={confirmPin}
                  onChange={e => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Re-enter 6 digits"
                  className="w-full bg-[#070c10] border border-white/[0.1] focus:border-[#14e071] rounded-xl px-3.5 py-2.5 text-white font-mono text-base tracking-[0.4em] text-center outline-none"
                />
              </div>

              {pinError && (
                <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{pinError}</span>
                </div>
              )}

              {pinSuccess && (
                <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[#14e071] flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{pinSuccess}</span>
                </div>
              )}

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  disabled={pinSaving}
                  onClick={() => setShowPinModal(false)}
                  className="w-1/3 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-slate-300 font-semibold transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={pinSaving || newPin.length !== 6 || confirmPin.length !== 6}
                  className="flex-1 py-2.5 rounded-xl apex-glow-btn disabled:opacity-50 font-bold uppercase tracking-wider transition cursor-pointer"
                >
                  {pinSaving ? 'Saving...' : adminHasPinCode ? 'Update 6-Digit Code' : 'Save 6-Digit Code'}
                </button>
              </div>

              {adminHasPinCode && (
                <div className="pt-2 border-t border-white/[0.08] flex justify-center">
                  <button
                    type="button"
                    disabled={pinSaving}
                    onClick={() => void handleRemovePin()}
                    className="text-[11px] text-rose-400 hover:text-rose-300 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Disable 6-Digit Code Login</span>
                  </button>
                </div>
              )}
            </form>
          </div>
        </div>
      )}
    </>
  );
};
