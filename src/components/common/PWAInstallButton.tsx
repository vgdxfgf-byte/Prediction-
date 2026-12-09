import React, { useState } from 'react';
import { Download, Smartphone, Share, PlusSquare, Monitor, X, CheckCircle2 } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'menu' | 'banner' | 'login' | 'dashboard';
  onAfterClick?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'header',
  onAfterClick
}) => {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installedToast, setInstalledToast] = useState(false);

  // Automatically suppress once running as an installed standalone PWA
  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      setInstalling(true);
      const accepted = await install();
      setInstalling(false);
      if (accepted) {
        setInstalledToast(true);
        window.setTimeout(() => setInstalledToast(false), 3000);
        onAfterClick?.();
      }
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      {variant === 'login' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          disabled={installing}
          className="w-full py-2.5 px-4 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-[#14e071]/40 text-[#14e071] font-bold text-xs flex items-center justify-center gap-2 transition shadow-sm cursor-pointer disabled:opacity-60"
        >
          <Download className="w-4 h-4 shrink-0" />
          <span>{installing ? 'Installing App...' : 'Install App'}</span>
        </button>
      ) : variant === 'dashboard' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          disabled={installing}
          className="flex-1 md:flex-none px-4 py-2.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-[#14e071] border border-[#14e071]/40 font-semibold text-xs flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition cursor-pointer disabled:opacity-60"
        >
          <Download className="w-4 h-4 shrink-0" />
          <span>{installing ? 'Installing...' : 'Install App'}</span>
        </button>
      ) : variant === 'banner' ? (
        <div className="rounded-2xl bg-gradient-to-r from-[#0a1c16] via-[#0b181c] to-[#0a161d] border border-[#14e071]/35 px-4 py-3 flex items-center justify-between gap-3 shadow-[0_12px_30px_-14px_rgba(20,224,113,0.45)]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#16f27b] to-[#0bb55a] flex items-center justify-center shrink-0 shadow-[0_0_18px_-4px_rgba(20,224,113,0.7)]">
              <Smartphone className="w-5 h-5 text-[#04130b] stroke-[2.3]" />
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-black text-white leading-tight truncate">
                Install ApexPredict App
              </div>
              <div className="text-[11px] text-slate-300 leading-snug truncate">
                One-tap launch &amp; full-screen experience on Phone &amp; Laptop
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleClick()}
            disabled={installing}
            className="px-3.5 py-2 rounded-xl apex-glow-btn disabled:opacity-60 font-black text-xs whitespace-nowrap shrink-0 flex items-center gap-1.5 transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>{installing ? 'Installing...' : 'Install App'}</span>
          </button>
        </div>
      ) : variant === 'menu' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          disabled={installing}
          className="w-full text-left px-3 py-2 text-xs text-[#14e071] hover:bg-emerald-500/10 rounded-lg flex items-center gap-2 font-semibold cursor-pointer"
        >
          <Download className="w-4 h-4 shrink-0" />
          <span>{installing ? 'Installing...' : 'Install App'}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleClick()}
          disabled={installing}
          title={isIOS ? 'Install ApexPredict on iPhone / iPad' : 'Install ApexPredict App'}
          className="flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-emerald-500/15 border border-white/[0.12] hover:border-[#14e071]/45 text-slate-100 hover:text-[#14e071] text-xs font-bold whitespace-nowrap shrink-0 transition cursor-pointer disabled:opacity-60"
        >
          <Download className="w-3.5 h-3.5 text-[#14e071] shrink-0" />
          <span className="hidden sm:inline">{installing ? 'Installing...' : 'Install App'}</span>
          <span className="sm:hidden">Install</span>
        </button>
      )}

      {installedToast && (
        <div className="fixed bottom-20 lg:bottom-5 right-4 z-50 flex items-center gap-2 rounded-xl bg-[#0a161d] border border-[#14e071]/45 px-3.5 py-2.5 text-xs font-semibold text-[#14e071] shadow-2xl">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>ApexPredict installed! Open it from your home screen.</span>
        </div>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-sm bg-[#0d151b] border border-white/[0.1] rounded-2xl shadow-2xl overflow-hidden text-xs"
            onClick={e => e.stopPropagation()}
          >
            <div className="p-4 border-b border-white/[0.08] flex items-center justify-between bg-[#080e13]">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-[#14e071]/15 border border-[#14e071]/35 flex items-center justify-center">
                  <Smartphone className="w-4 h-4 text-[#14e071]" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-white">Install ApexPredict App</h3>
                  <p className="text-[11px] text-slate-400">Add to your Home Screen or Desktop</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-white/[0.06] transition cursor-pointer"
                aria-label="Close install instructions"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3.5 text-slate-300">
              {isIOS ? (
                <div className="space-y-2.5">
                  <p className="text-slate-300 leading-relaxed">
                    Install ApexPredict on your iPhone or iPad for full-screen, one-tap access:
                  </p>
                  <div className="space-y-2 bg-[#070d11] border border-white/[0.07] rounded-xl p-3">
                    <div className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#14e071]/15 text-[#14e071] font-bold flex items-center justify-center shrink-0 text-[11px]">
                        1
                      </span>
                      <p className="leading-snug">
                        Tap the <strong className="text-white inline-flex items-center gap-1"><Share className="w-3.5 h-3.5 text-sky-400 inline" /> Share</strong> button in Safari&apos;s bottom toolbar.
                      </p>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#14e071]/15 text-[#14e071] font-bold flex items-center justify-center shrink-0 text-[11px]">
                        2
                      </span>
                      <p className="leading-snug">
                        Scroll down and tap <strong className="text-white inline-flex items-center gap-1"><PlusSquare className="w-3.5 h-3.5 text-[#14e071] inline" /> Add to Home Screen</strong>, then tap <strong className="text-white">Add</strong>.
                      </p>
                    </div>
                  </div>
                </div>
              ) : isAndroid ? (
                <div className="space-y-2.5">
                  <p className="text-slate-300 leading-relaxed">
                    Install ApexPredict directly on your Android phone:
                  </p>
                  <div className="space-y-2 bg-[#070d11] border border-white/[0.07] rounded-xl p-3">
                    <div className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#14e071]/15 text-[#14e071] font-bold flex items-center justify-center shrink-0 text-[11px]">
                        1
                      </span>
                      <p className="leading-snug">
                        Open this app in <strong className="text-white">Chrome</strong> and tap the <strong className="text-white">⋮</strong> menu in the top right.
                      </p>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-[#14e071]/15 text-[#14e071] font-bold flex items-center justify-center shrink-0 text-[11px]">
                        2
                      </span>
                      <p className="leading-snug">
                        Tap <strong className="text-white">Install app</strong> (or <strong className="text-white">Add to Home screen</strong>) and confirm <strong className="text-white">Install</strong>.
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-slate-300 leading-relaxed">
                    Install ApexPredict on your laptop or phone for instant full-screen launch:
                  </p>
                  <div className="space-y-2 bg-[#070d11] border border-white/[0.07] rounded-xl p-3">
                    <div className="flex items-start gap-2.5">
                      <Monitor className="w-4 h-4 text-[#14e071] shrink-0 mt-0.5" />
                      <p className="leading-snug">
                        <strong className="text-white">Laptop (Chrome / Edge):</strong> Click the <strong className="text-white">Install</strong> icon on the right side of the browser address bar, or open menu <strong className="text-white">⋮ → Cast, save, and share → Install page as app</strong>.
                      </p>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <Smartphone className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                      <p className="leading-snug">
                        <strong className="text-white">Phone:</strong> In Android Chrome tap <strong className="text-white">⋮ → Install app</strong>; on iPhone Safari tap <strong className="text-white">Share → Add to Home Screen</strong>.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setShowGuide(false);
                  onAfterClick?.();
                }}
                className="w-full py-2.5 rounded-xl apex-glow-btn font-bold text-xs cursor-pointer transition"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
