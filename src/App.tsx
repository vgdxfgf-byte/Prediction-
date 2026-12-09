/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence, MotionConfig } from 'motion/react';
import { AppProvider, useApp } from './context/AppContext';
import { Header } from './components/common/Header';
import { BetSlipModal } from './components/common/BetSlipModal';
import { BetBuilderBar } from './components/common/BetBuilderBar';
import { OfflineIndicator } from './components/common/OfflineIndicator';
import {
  getUserSupportChatId,
  extractIssuedChatIdFromNotes,
  subscribeIdChatThread
} from './services/firestoreService';

// User Portal Components
import { UserLogin } from './components/user/UserLogin';
import { UserDashboard } from './components/user/UserDashboard';
import { PredictionsView } from './components/user/PredictionsView';
import { PredictionHistoryView } from './components/user/PredictionHistoryView';
import { WalletView } from './components/user/WalletView';
import { ProfileView } from './components/user/ProfileView';
import { NewIdChatModal } from './components/user/NewIdChatModal';

// Admin Portal Components
import { AdminLogin } from './components/admin/AdminLogin';
import { AdminDashboard } from './components/admin/AdminDashboard';
import { AdminUserManagement } from './components/admin/AdminUserManagement';
import { AdminCoinManagement } from './components/admin/AdminCoinManagement';
import { AdminPredictions } from './components/admin/AdminPredictions';
import {
  AdminRequests,
  type AdminRequestsSubTab,
  type AdminRequestsStatusFilter
} from './components/admin/AdminRequests';
import { AdminAuditLogs } from './components/admin/AdminAuditLogs';
import { AdminIdChats } from './components/admin/AdminIdChats';

import { Prediction } from './types';
import {
  ShieldCheck,
  LayoutDashboard,
  Users,
  BarChart3,
  Coins,
  ArrowDownUp,
  Landmark,
  FileText,
  LogOut,
  Home,
  Compass,
  Trophy,
  AlertTriangle,
  Wallet,
  Layers,
  MessageSquareText,
  BellRing,
  X
} from 'lucide-react';

const MainAppContent: React.FC = () => {
  const {
    activePortal,
    setActivePortal,
    currentUser,
    adminUser,
    isHydrating,
    logout,
    deposits,
    withdrawals,
    idChats,
    predictions,
    portalDataError,
    incomingChatAlert,
    dismissIncomingChatAlert
  } = useApp();

  // Navigation State — default to User Dashboard so users land on the rich home UI immediately
  const [userTab, setUserTab] = useState<string>('dashboard');
  const [adminTab, setAdminTab] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('tab') === 'id_chats') return 'id_chats';
    }
    return 'dashboard';
  });
  const [adminSelectedChatId, setAdminSelectedChatId] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      return params.get('chatId');
    }
    return null;
  });

  // Open specific ID chat when Admin taps a mobile/desktop notification
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const handleSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'OPEN_ADMIN_ID_CHAT') {
        setActivePortal('admin');
        setAdminTab('id_chats');
        if (typeof event.data.chatId === 'string' && event.data.chatId) {
          setAdminSelectedChatId(event.data.chatId);
        }
      }
    };
    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', handleSwMessage);
  }, [setActivePortal]);

  // Auto-dismiss incoming chat toast after 12 seconds
  useEffect(() => {
    if (!incomingChatAlert) return;
    const timer = window.setTimeout(() => {
      dismissIncomingChatAlert();
    }, 12000);
    return () => window.clearTimeout(timer);
  }, [incomingChatAlert, dismissIncomingChatAlert]);

  // Bet Slip & Bet Builder Modal State
  const [betModalPrediction, setBetModalPrediction] = useState<Prediction | null>(null);
  const [betModalChoice, setBetModalChoice] = useState<'YES' | 'NO'>('YES');
  const [betBuilderOpen, setBetBuilderOpen] = useState<boolean>(false);

  // User Profile / Change Password Modal & Live Admin Chat Modal
  const [showProfileModal, setShowProfileModal] = useState<boolean>(false);
  const [showUserIdChat, setShowUserIdChat] = useState<boolean>(false);
  const [hasUnreadUserChat, setHasUnreadUserChat] = useState<boolean>(false);

  useEffect(() => {
    if (activePortal !== 'user' || !currentUser?.id) {
      setHasUnreadUserChat(false);
      return;
    }
    const chatIds = Array.from(
      new Set(
        [
          getUserSupportChatId(currentUser.id),
          extractIssuedChatIdFromNotes(currentUser.notes)
        ].filter((id): id is string => Boolean(id))
      )
    );
    const unreadMap: Record<string, boolean> = {};
    const unsubs = chatIds.map(chatId =>
      subscribeIdChatThread(chatId, thread => {
        unreadMap[chatId] = Boolean(thread?.unreadByUser);
        setHasUnreadUserChat(Object.values(unreadMap).some(Boolean));
      })
    );
    return () => unsubs.forEach(u => u());
  }, [activePortal, currentUser?.id, currentUser?.notes]);

  // Quick Action triggers for Wallet
  const [walletInitialModal, setWalletInitialModal] = useState<'deposit' | 'withdraw' | null>(null);
  const [walletInitialTab, setWalletInitialTab] = useState<'transactions' | 'deposits' | 'withdrawals' | null>(null);

  // Quick Action triggers for Admin
  const [adminCreateUserOpen, setAdminCreateUserOpen] = useState<boolean>(false);
  const [adminCreatePredOpen, setAdminCreatePredOpen] = useState<boolean>(false);
  const [adminPreselectedUserId, setAdminPreselectedUserId] = useState<string | undefined>(undefined);
  const [adminRequestsInitialTab, setAdminRequestsInitialTab] = useState<AdminRequestsSubTab | undefined>(undefined);
  const [adminRequestsInitialStatus, setAdminRequestsInitialStatus] = useState<AdminRequestsStatusFilter | undefined>(undefined);

  const pendingRequestsCount =
    deposits.filter(d => d.status === 'pending').length +
    withdrawals.filter(w => w.status === 'pending' || w.status === 'processing').length;
  const unreadIdChatsCount = idChats.filter(c => c.unreadByAdmin).length;

  if (isHydrating) {
    return (
      <div className="min-h-screen bg-[#060b0e] text-slate-200 flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 rounded-full border-2 border-[#14e071]/25 border-t-[#14e071] animate-spin" />
        <p className="text-xs text-slate-400 font-medium tracking-wide">
          Connecting to ApexPredict...
        </p>
      </div>
    );
  }

  const handleSelectPrediction = (pred: Prediction, choice: 'YES' | 'NO') => {
    setBetModalPrediction(pred);
    setBetModalChoice(choice);
  };

  const handleOpenDeposit = () => {
    setUserTab('wallet');
    setWalletInitialTab(null);
    setWalletInitialModal('deposit');
  };

  const handleOpenWithdraw = () => {
    setUserTab('wallet');
    setWalletInitialTab('withdrawals');
    setWalletInitialModal('withdraw');
  };

  const handleOpenWalletTab = (tab: 'transactions' | 'deposits' | 'withdrawals') => {
    setWalletInitialModal(null);
    setWalletInitialTab(tab);
    setUserTab('wallet');
  };

  const handleAdjustCoinsForUser = (userId: string) => {
    setAdminPreselectedUserId(userId);
    setAdminTab('coins');
  };

  // --- RENDERING LOGIC ---

  // 1. ADMIN PORTAL
  if (activePortal === 'admin') {
    if (!adminUser) {
      return (
        <div className="min-h-screen bg-[#060b0e] text-slate-100 flex flex-col justify-between">
          <Header currentTab={adminTab} setCurrentTab={setAdminTab} />
          <AdminLogin onGoToUserApp={() => setActivePortal('user')} />
          <footer className="py-4 text-center text-xs text-slate-500 border-t border-white/[0.06]">
            ApexPredict © 2026 • Administrator Console
          </footer>
        </div>
      );
    }

    const adminNavItems = [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'users', label: 'Users', icon: Users },
      { id: 'predictions', label: 'Markets', icon: BarChart3 },
      { id: 'coins', label: 'Coins', icon: Coins },
      {
        id: 'requests',
        label: 'Deposit & Withdrawals',
        icon: ArrowDownUp,
        badge: pendingRequestsCount
      },
      {
        id: 'id_chats',
        label: 'ID Chat',
        icon: MessageSquareText,
        badge: unreadIdChatsCount
      },
      { id: 'gateway', label: 'Deposits & UPI', icon: Landmark },
      { id: 'audit', label: 'Audit Logs', icon: FileText }
    ];

    return (
      <div className="min-h-screen bg-[#060b0e] text-slate-100 flex flex-col justify-between">
        <Header currentTab={adminTab} setCurrentTab={setAdminTab} />

        <div className="flex-1 max-w-[1440px] w-full mx-auto flex gap-6 px-4 sm:px-6 lg:px-8 py-6">
          {/* Desktop Left Navigation Rail (Screen 3 style) */}
          <aside className="hidden lg:flex flex-col w-60 shrink-0">
            <div className="sticky top-22 rounded-2xl bg-[#0b1217] border border-white/[0.07] p-3 flex flex-col justify-between min-h-[calc(100vh-8rem)] shadow-2xl">
              <div className="space-y-1">
                {adminNavItems.map(item => {
                  const Icon = item.icon;
                  const isActive = adminTab === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => setAdminTab(item.id)}
                      className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                        isActive
                          ? 'bg-emerald-500/15 text-[#14e071] border border-emerald-500/35 shadow-[0_0_22px_-10px_rgba(20,224,113,0.7)]'
                          : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04] border border-transparent'
                      }`}
                    >
                      <span className="flex items-center gap-3 whitespace-nowrap">
                        <Icon className={`w-4 h-4 ${isActive ? 'text-[#14e071]' : 'text-slate-400'}`} />
                        {item.label}
                      </span>
                      {item.badge ? (
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-slate-950 font-mono-numbers">
                          {item.badge}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <div className="pt-3 mt-4 border-t border-white/[0.07] space-y-1">
                <button
                  onClick={() => {
                    setActivePortal('user');
                    setUserTab('dashboard');
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-white/[0.04] transition cursor-pointer"
                >
                  <Layers className="w-4 h-4" />
                  Switch to User App
                </button>
                <button
                  onClick={logout}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-semibold text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  Logout
                </button>
              </div>
            </div>
          </aside>

          {/* Admin Main Content */}
          <main className="flex-1 min-w-0">
            <AnimatePresence mode="wait">
              <motion.div
                key={adminTab}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              >
                {adminTab === 'dashboard' && (
                  <AdminDashboard
                    onNavigateTab={setAdminTab}
                    onOpenCreateUser={() => {
                      setAdminTab('users');
                      setAdminCreateUserOpen(true);
                    }}
                    onOpenCreatePrediction={() => {
                      setAdminTab('predictions');
                      setAdminCreatePredOpen(true);
                    }}
                    onOpenPaymentGateway={() => setAdminTab('gateway')}
                    onOpenRequests={(subTab, status) => {
                      setAdminRequestsInitialTab(subTab);
                      setAdminRequestsInitialStatus(status);
                      setAdminTab('requests');
                    }}
                  />
                )}

                {adminTab === 'users' && (
                  <AdminUserManagement
                    initialCreateOpen={adminCreateUserOpen}
                    onClearInitialCreate={() => setAdminCreateUserOpen(false)}
                    onAdjustCoinsForUser={handleAdjustCoinsForUser}
                  />
                )}

                {adminTab === 'coins' && (
                  <AdminCoinManagement
                    preselectedUserId={adminPreselectedUserId}
                    onClearPreselected={() => setAdminPreselectedUserId(undefined)}
                  />
                )}

                {adminTab === 'predictions' && (
                  <AdminPredictions
                    initialCreateOpen={adminCreatePredOpen}
                    onClearInitialCreate={() => setAdminCreatePredOpen(false)}
                  />
                )}

                {adminTab === 'requests' && (
                  <AdminRequests
                    key="requests"
                    initialTab={adminRequestsInitialTab}
                    initialStatusFilter={adminRequestsInitialStatus}
                    onClearInitialTab={() => {
                      setAdminRequestsInitialTab(undefined);
                      setAdminRequestsInitialStatus(undefined);
                    }}
                  />
                )}

                {adminTab === 'id_chats' && (
                  <AdminIdChats
                    initialSelectedChatId={adminSelectedChatId}
                    onClearInitialSelectedChatId={() => setAdminSelectedChatId(null)}
                  />
                )}

                {adminTab === 'gateway' && <AdminRequests key="gateway" initialTab="gateway" />}

                {adminTab === 'audit' && <AdminAuditLogs />}
              </motion.div>
            </AnimatePresence>
          </main>
        </div>

        <footer className="py-5 text-center text-xs text-slate-500 border-t border-white/[0.06] bg-[#060b0e]">
          <div className="max-w-[1440px] mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-2">
            <span>ApexPredict • Admin Control Center</span>
            <div className="flex items-center gap-3 text-slate-400">
              <span className="flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-[#14e071]" />
                Encrypted Ledger Synced
              </span>
              <span>·</span>
              <button
                onClick={() => setActivePortal('user')}
                className="text-[#14e071] hover:text-emerald-300 font-semibold cursor-pointer"
              >
                Switch to User App →
              </button>
            </div>
          </div>
        </footer>

        {/* Live Incoming ID Chat Alert Banner (visible across all Admin tabs) */}
        <AnimatePresence>
          {incomingChatAlert && (
            <motion.div
              key={incomingChatAlert.id}
              initial={{ opacity: 0, y: 20, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 16, scale: 0.96 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="fixed bottom-4 right-4 left-4 sm:left-auto sm:w-96 z-50 rounded-2xl bg-[#0a141b] border border-[#14e071]/45 shadow-[0_20px_50px_-12px_rgba(0,0,0,0.9)] p-4 flex items-start gap-3"
            >
              <div className="w-9 h-9 rounded-xl bg-[#14e071]/15 border border-[#14e071]/40 flex items-center justify-center shrink-0">
                <BellRing className="w-4 h-4 text-[#14e071]" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-black text-white truncate">
                    New ID Chat · {incomingChatAlert.senderName}
                    {incomingChatAlert.username ? ` (@${incomingChatAlert.username})` : ''}
                  </p>
                  <button
                    type="button"
                    onClick={dismissIncomingChatAlert}
                    className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition cursor-pointer shrink-0"
                    aria-label="Dismiss alert"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-xs text-slate-300 line-clamp-2 mt-0.5">
                  {incomingChatAlert.messageText}
                </p>
                <div className="mt-2.5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAdminSelectedChatId(incomingChatAlert.chatId);
                      setAdminTab('id_chats');
                      dismissIncomingChatAlert();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#14e071] hover:bg-[#19f07c] text-[#04130b] text-[11px] font-black transition cursor-pointer"
                  >
                    Open Chat
                  </button>
                  <button
                    type="button"
                    onClick={dismissIncomingChatAlert}
                    className="px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-slate-300 text-[11px] font-semibold transition cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  // 2. USER PORTAL
  if (!currentUser) {
    return (
      <div className="min-h-screen bg-[#060b0e] text-slate-100 flex flex-col justify-between">
        <Header currentTab={userTab} setCurrentTab={setUserTab} />
        <UserLogin onGoToAdmin={() => setActivePortal('admin')} />
        <footer className="py-4 text-center text-xs text-slate-500 border-t border-white/[0.06]">
          ApexPredict Sports &amp; Events Prediction Platform © 2026
        </footer>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#060b0e] text-slate-100 flex flex-col justify-between">
      <Header
        currentTab={userTab}
        setCurrentTab={setUserTab}
        onOpenDeposit={handleOpenDeposit}
        onOpenWithdraw={handleOpenWithdraw}
        onOpenWithdrawalHistory={() => handleOpenWalletTab('withdrawals')}
        onOpenProfile={() => setShowProfileModal(true)}
        onOpenChat={() => setShowUserIdChat(true)}
        onOpenBetBuilder={() => setBetBuilderOpen(true)}
        hasUnreadChat={hasUnreadUserChat}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-28 lg:pb-10">
        {portalDataError && (
          <div className="mb-4 p-3 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-200 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              Some live ledger records could not sync right now ({portalDataError}). Try refreshing or signing in again.
            </span>
          </div>
        )}

        <AnimatePresence mode="wait">
          <motion.div
            key={userTab}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          >
            {userTab === 'dashboard' && (
              <UserDashboard
                onSelectPrediction={handleSelectPrediction}
                onNavigateTab={setUserTab}
                onOpenWalletTab={handleOpenWalletTab}
                onOpenDeposit={handleOpenDeposit}
                onOpenWithdraw={handleOpenWithdraw}
                onOpenProfile={() => setShowProfileModal(true)}
                onOpenIdChat={() => setShowUserIdChat(true)}
                onOpenBetBuilder={() => setBetBuilderOpen(true)}
                hasUnreadChat={hasUnreadUserChat}
              />
            )}

            {userTab === 'predictions' && (
              <PredictionsView
                onSelectPrediction={handleSelectPrediction}
                onOpenBetBuilder={() => setBetBuilderOpen(true)}
              />
            )}

            {userTab === 'history' && (
              <PredictionHistoryView onGoToMarkets={() => setUserTab('predictions')} />
            )}

            {userTab === 'wallet' && (
              <WalletView
                initialModal={walletInitialModal}
                onClearInitialModal={() => setWalletInitialModal(null)}
                initialTab={walletInitialTab}
                onClearInitialTab={() => setWalletInitialTab(null)}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Mobile Bottom Dock */}
      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#080f14]/95 backdrop-blur-lg border-t border-white/[0.08] px-1.5 py-1.5"
      >
        <div className="max-w-md mx-auto grid grid-cols-4 items-center">
          <button
            type="button"
            onClick={() => setUserTab('dashboard')}
            className={`flex flex-col items-center gap-0.5 py-1 rounded-xl text-[10px] font-semibold transition cursor-pointer ${
              userTab === 'dashboard' ? 'text-[#14e071]' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Home className="w-4 h-4" />
            <span>Home</span>
          </button>

          <button
            type="button"
            onClick={() => setUserTab('predictions')}
            className={`flex flex-col items-center gap-0.5 py-1 rounded-xl text-[10px] font-semibold transition cursor-pointer ${
              userTab === 'predictions' ? 'text-[#14e071]' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Compass className="w-4 h-4" />
            <span>Markets</span>
          </button>

          <button
            type="button"
            onClick={() => setUserTab('history')}
            className={`flex flex-col items-center gap-0.5 py-1 rounded-xl text-[10px] font-semibold transition cursor-pointer ${
              userTab === 'history' ? 'text-[#14e071]' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Trophy className="w-4 h-4" />
            <span>Results</span>
          </button>

          <button
            type="button"
            onClick={() => setUserTab('wallet')}
            className={`flex flex-col items-center gap-0.5 py-1 rounded-xl text-[10px] font-semibold transition cursor-pointer ${
              userTab === 'wallet' ? 'text-[#14e071]' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Wallet className="w-4 h-4" />
            <span>Wallet</span>
          </button>
        </div>
      </nav>

      {/* Persistent Bet Builder Combo Bar & Drawer */}
      <BetBuilderBar
        isOpen={betBuilderOpen}
        setIsOpen={setBetBuilderOpen}
        onSuccessViewHistory={() => setUserTab('history')}
        onOpenDeposit={handleOpenDeposit}
        onGoToMarkets={() => setUserTab('predictions')}
      />

      {/* Floating Bet Slip Modal */}
      <AnimatePresence>
        {betModalPrediction && (
          <BetSlipModal
            prediction={predictions.find(p => p.id === betModalPrediction.id) || betModalPrediction}
            initialChoice={betModalChoice}
            onClose={() => setBetModalPrediction(null)}
            onSuccessViewHistory={() => {
              setUserTab('history');
            }}
            onOpenDeposit={handleOpenDeposit}
          />
        )}
      </AnimatePresence>

      {/* User Profile / Change Password Modal */}
      <AnimatePresence>
        {showProfileModal && (
          <ProfileView onClose={() => setShowProfileModal(false)} />
        )}
      </AnimatePresence>

      {/* Logged-in User Live Support Chat with Admin */}
      <NewIdChatModal
        isOpen={showUserIdChat}
        onClose={() => setShowUserIdChat(false)}
        defaultVisitorName={currentUser.fullName}
        loggedInUser={{
          id: currentUser.id,
          username: currentUser.username,
          fullName: currentUser.fullName,
          notes: currentUser.notes,
          ownerUid: currentUser.ownerUid
        }}
      />

      {/* Footer */}
      <footer className="hidden lg:block py-5 text-center text-xs text-slate-500 border-t border-white/[0.06] bg-[#060b0e]">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>ApexPredict Sports &amp; Events Prediction Platform • 100% Fair Coin Settlement</span>
          <div className="flex items-center gap-3 text-slate-400">
            <span>Instant Coin Settlement</span>
            <span>·</span>
            <button
              onClick={() => setActivePortal('admin')}
              className="text-[#14e071] hover:text-emerald-300 font-semibold cursor-pointer"
            >
              Administrator Access →
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <AppProvider>
        <MainAppContent />
        <OfflineIndicator />
      </AppProvider>
    </MotionConfig>
  );
}
