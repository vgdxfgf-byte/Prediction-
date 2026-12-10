import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { generateRedeemCodeString, normalizeRedeemCode } from '../../services/firestoreService';
import type { RedeemCode } from '../../types';
import {
  Ticket,
  Sparkles,
  Copy,
  Check,
  Plus,
  Trash2,
  Power,
  Search,
  AlertCircle,
  CheckCircle2,
  Clock,
  Coins,
  Users
} from 'lucide-react';

type CodeFilter = 'all' | 'active' | 'used' | 'inactive';

function getCodeStatus(code: RedeemCode, nowMs: number): 'active' | 'used' | 'expired' | 'disabled' {
  if (!code.active) return 'disabled';
  if (code.usedCount >= code.maxUses) return 'used';
  if (code.expiresAt && new Date(code.expiresAt).getTime() <= nowMs) return 'expired';
  return 'active';
}

export const AdminRedeemCodes: React.FC = () => {
  const { redeemCodes, createRedeemCode, toggleRedeemCode, deleteRedeemCode, nowMs } = useApp();

  // Create form state
  const [codeInput, setCodeInput] = useState<string>(() => generateRedeemCodeString('APEX'));
  const [coinsInput, setCoinsInput] = useState<string>('1000');
  const [maxUsesInput, setMaxUsesInput] = useState<string>('1');
  const [expiresAtInput, setExpiresAtInput] = useState<string>('');
  const [noteInput, setNoteInput] = useState<string>('');
  const [creating, setCreating] = useState<boolean>(false);
  const [formError, setFormError] = useState<string>('');
  const [createdBanner, setCreatedBanner] = useState<{ code: string; coins: number } | null>(null);

  // List controls
  const [filter, setFilter] = useState<CodeFilter>('all');
  const [search, setSearch] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [listError, setListError] = useState<string>('');

  const handleCopy = (text: string, key: string) => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      void navigator.clipboard.writeText(text);
    }
    setCopiedId(key);
    setTimeout(() => setCopiedId(prev => (prev === key ? null : prev)), 2000);
  };

  const handleGenerateCode = () => {
    setCodeInput(generateRedeemCodeString('APEX'));
    setFormError('');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setCreatedBanner(null);

    const normalized = normalizeRedeemCode(codeInput);
    const coins = Math.floor(Number(coinsInput));
    const maxUses = Math.floor(Number(maxUsesInput));

    if (!normalized || normalized.length < 6) {
      setFormError('Code must be at least 6 characters (letters, numbers, - or _).');
      return;
    }
    if (!Number.isFinite(coins) || coins <= 0) {
      setFormError('Enter a valid coin value greater than 0.');
      return;
    }
    if (!Number.isFinite(maxUses) || maxUses < 1) {
      setFormError('Max uses must be at least 1.');
      return;
    }

    setCreating(true);
    const res = await createRedeemCode({
      code: normalized,
      coins,
      maxUses,
      note: noteInput.trim() || undefined,
      expiresAt: expiresAtInput ? new Date(expiresAtInput).toISOString() : null
    });
    setCreating(false);

    if (!res.success) {
      setFormError(res.error || 'Failed to create redeem code.');
      return;
    }

    setCreatedBanner({ code: res.code || normalized, coins });
    setCodeInput(generateRedeemCodeString('APEX'));
    setNoteInput('');
    setExpiresAtInput('');
  };

  const handleToggle = async (item: RedeemCode) => {
    setListError('');
    setBusyId(item.id);
    const res = await toggleRedeemCode(item.id, !item.active);
    setBusyId(null);
    if (!res.success) {
      setListError(res.error || 'Failed to update code status.');
    }
  };

  const handleDelete = async (codeId: string) => {
    setListError('');
    setBusyId(codeId);
    const res = await deleteRedeemCode(codeId);
    setBusyId(null);
    setConfirmDeleteId(null);
    if (!res.success) {
      setListError(res.error || 'Failed to delete redeem code.');
    }
  };

  const activeCount = redeemCodes.filter(c => getCodeStatus(c, nowMs) === 'active').length;
  const totalRedemptions = redeemCodes.reduce((sum, c) => sum + c.usedCount, 0);
  const totalCoinsCredited = redeemCodes.reduce((sum, c) => sum + c.usedCount * c.coins, 0);

  const filteredCodes = redeemCodes.filter(item => {
    const status = getCodeStatus(item, nowMs);
    if (filter === 'active' && status !== 'active') return false;
    if (filter === 'used' && status !== 'used') return false;
    if (filter === 'inactive' && status !== 'disabled' && status !== 'expired') return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      const hay = [item.code, item.note, item.lastRedeemedBy, String(item.coins)]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
      {/* Left Column: Create Redeem Code Form */}
      <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 shadow-xl space-y-4 h-fit">
        <div className="border-b border-slate-800 pb-3">
          <h3 className="font-bold text-sm text-white flex items-center gap-2">
            <Ticket className="w-4 h-4 text-emerald-400" />
            Create Redeem Code
          </h3>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Generate a coin voucher code to send to a user. Users enter it in Deposit to instantly add coins to their wallet.
          </p>
        </div>

        {createdBanner && (
          <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/35 space-y-2 text-xs">
            <div className="flex items-center gap-1.5 font-bold text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Code Created ({createdBanner.coins.toLocaleString()} Coins)</span>
            </div>
            <div className="flex items-center justify-between gap-2 bg-slate-950 px-3 py-2 rounded-lg border border-emerald-500/30">
              <span className="font-mono font-black text-emerald-400 tracking-wider text-sm">
                {createdBanner.code}
              </span>
              <button
                type="button"
                onClick={() => handleCopy(createdBanner.code, 'banner_copy')}
                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] flex items-center gap-1 shrink-0 cursor-pointer transition"
              >
                {copiedId === 'banner_copy' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === 'banner_copy' ? 'Copied' : 'Copy Code'}
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleCreate} className="space-y-3.5 text-xs">
          {/* Code String */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-slate-300 font-semibold">Redeem Code</label>
              <button
                type="button"
                onClick={handleGenerateCode}
                className="text-[11px] font-bold text-emerald-400 hover:text-emerald-300 flex items-center gap-1 cursor-pointer"
              >
                <Sparkles className="w-3 h-3" />
                Generate Random
              </button>
            </div>
            <input
              type="text"
              required
              minLength={6}
              maxLength={32}
              value={codeInput}
              onChange={e => {
                setCodeInput(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''));
                setFormError('');
              }}
              placeholder="e.g. APEX-8K4M-9P2Q"
              className="w-full bg-slate-950 border border-slate-700 focus:border-emerald-500 rounded-xl px-3.5 py-2.5 text-sm font-mono font-bold tracking-wider text-emerald-300 uppercase outline-none"
            />
          </div>

          {/* Coin Value */}
          <div className="space-y-1">
            <label className="text-slate-300 font-semibold block">Coins to Credit</label>
            <input
              type="number"
              required
              min={1}
              max={10000000}
              value={coinsInput}
              onChange={e => {
                setCoinsInput(e.target.value);
                setFormError('');
              }}
              className="w-full bg-slate-950 border border-slate-700 focus:border-emerald-500 rounded-xl px-3.5 py-2.5 text-sm font-mono font-bold text-white outline-none"
            />
            <div className="grid grid-cols-5 gap-1.5 pt-1">
              {[500, 1000, 2500, 5000, 10000].map(val => (
                <button
                  key={val}
                  type="button"
                  onClick={() => {
                    setCoinsInput(String(val));
                    setFormError('');
                  }}
                  className={`py-1 rounded-lg text-[10px] font-mono font-bold transition cursor-pointer ${
                    Number(coinsInput) === val
                      ? 'bg-emerald-600/30 border border-emerald-500/60 text-emerald-300'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                  }`}
                >
                  {val >= 1000 ? `${val / 1000}k` : val}
                </button>
              ))}
            </div>
          </div>

          {/* Max Uses */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-slate-300 font-semibold">Max Uses (1 per user)</label>
              <span className="text-[10px] text-slate-500">1 = Single user voucher</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                required
                min={1}
                max={10000}
                value={maxUsesInput}
                onChange={e => {
                  setMaxUsesInput(e.target.value);
                  setFormError('');
                }}
                className="w-24 bg-slate-950 border border-slate-700 focus:border-emerald-500 rounded-xl px-3 py-2 text-sm font-mono font-bold text-white outline-none"
              />
              <div className="flex flex-1 gap-1.5">
                {[1, 5, 10, 50].map(u => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setMaxUsesInput(String(u))}
                    className={`flex-1 py-2 rounded-xl text-[11px] font-mono font-bold transition cursor-pointer ${
                      Number(maxUsesInput) === u
                        ? 'bg-emerald-600/30 border border-emerald-500/60 text-emerald-300'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                    }`}
                  >
                    {u}x
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Optional Expiry */}
          <div className="space-y-1">
            <label className="text-slate-400 font-semibold block">Expiry Date &amp; Time (Optional)</label>
            <input
              type="datetime-local"
              value={expiresAtInput}
              onChange={e => {
                setExpiresAtInput(e.target.value);
                setFormError('');
              }}
              className="w-full bg-slate-950 border border-slate-700 focus:border-emerald-500 rounded-xl px-3 py-2 text-xs text-white outline-none"
            />
          </div>

          {/* Optional Label / Note */}
          <div className="space-y-1">
            <label className="text-slate-400 font-semibold block">Label / Note (Optional)</label>
            <input
              type="text"
              maxLength={240}
              value={noteInput}
              onChange={e => setNoteInput(e.target.value)}
              placeholder="e.g. Deposit voucher for @alex or Bonus"
              className="w-full bg-slate-950 border border-slate-700 focus:border-emerald-500 rounded-xl px-3 py-2 text-xs text-white outline-none"
            />
          </div>

          {formError && (
            <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={creating}
            className="w-full py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 text-white font-bold uppercase tracking-wider shadow-lg shadow-emerald-950/40 flex items-center justify-center gap-1.5 cursor-pointer transition"
          >
            <Plus className="w-4 h-4" />
            {creating ? 'Creating Code...' : 'Create Redeem Code'}
          </button>
        </form>
      </div>

      {/* Right 2 Columns: Active & Past Redeem Codes List */}
      <div className="xl:col-span-2 bg-slate-900/90 rounded-2xl border border-slate-800 p-5 shadow-xl space-y-4">
        {/* Mini Stats Row */}
        <div className="grid grid-cols-3 gap-3">
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
            <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold flex items-center gap-1">
              <Ticket className="w-3 h-3 text-emerald-400" />
              Active Codes
            </div>
            <div className="text-lg font-black font-mono text-emerald-400 mt-0.5">{activeCount}</div>
          </div>
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
            <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold flex items-center gap-1">
              <Users className="w-3 h-3 text-sky-400" />
              Redemptions
            </div>
            <div className="text-lg font-black font-mono text-white mt-0.5">{totalRedemptions}</div>
          </div>
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
            <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold flex items-center gap-1">
              <Coins className="w-3 h-3 text-amber-400" />
              Coins Credited
            </div>
            <div className="text-lg font-black font-mono text-amber-400 mt-0.5">
              {totalCoinsCredited.toLocaleString()}
            </div>
          </div>
        </div>

        {/* Search & Status Filters */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-slate-800 pb-3">
          <div className="relative flex-1 sm:max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search code, note, or user..."
              className="w-full pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800 text-[11px] self-start sm:self-auto">
            {(
              [
                { id: 'all', label: `All (${redeemCodes.length})` },
                { id: 'active', label: `Active (${activeCount})` },
                { id: 'used', label: 'Used' },
                { id: 'inactive', label: 'Disabled / Expired' }
              ] as const
            ).map(f => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                  filter === f.id
                    ? 'bg-slate-800 text-emerald-400 font-bold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {listError && (
          <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-1.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{listError}</span>
          </div>
        )}

        {/* Codes List */}
        {filteredCodes.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-400 space-y-2">
            <Ticket className="w-8 h-8 text-slate-600 mx-auto" />
            <div>
              {redeemCodes.length === 0
                ? 'No redeem codes created yet. Create one on the left to share with users.'
                : 'No redeem codes match your current filter.'}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[600px] overflow-y-auto pr-1">
            {filteredCodes.map(item => {
              const status = getCodeStatus(item, nowMs);
              const isBusy = busyId === item.id;

              return (
                <div
                  key={item.id}
                  className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 hover:border-slate-700 transition space-y-2.5 text-xs"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center flex-wrap gap-2 min-w-0">
                      <span className="font-mono font-black text-sm tracking-wider text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-1 rounded-lg">
                        {item.code}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(item.code, item.id)}
                        className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition"
                        title="Copy redeem code"
                      >
                        {copiedId === item.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-400" />
                            <span className="text-emerald-400">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>

                      {status === 'active' && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[10px] font-bold uppercase">
                          Active
                        </span>
                      )}
                      {status === 'used' && (
                        <span className="px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-400 border border-sky-500/30 text-[10px] font-bold uppercase">
                          Fully Used
                        </span>
                      )}
                      {status === 'disabled' && (
                        <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700 text-[10px] font-bold uppercase">
                          Disabled
                        </span>
                      )}
                      {status === 'expired' && (
                        <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-400 border border-rose-500/30 text-[10px] font-bold uppercase">
                          Expired
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono font-black text-base text-white">
                        🪙 {item.coins.toLocaleString()}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-slate-900 border border-slate-800 font-mono text-[11px] text-slate-300">
                        {item.usedCount} / {item.maxUses} used
                      </span>
                    </div>
                  </div>

                  {/* Metadata & Actions Row */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-800/80 text-[11px] text-slate-400">
                    <div className="space-y-0.5 min-w-0">
                      {item.note && <div className="text-slate-300 font-medium truncate">Note: {item.note}</div>}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-slate-500">
                        <span>
                          Created:{' '}
                          {new Date(item.createdAt).toLocaleDateString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </span>
                        {item.expiresAt && (
                          <span className="flex items-center gap-1 text-amber-400/90">
                            <Clock className="w-3 h-3" />
                            Expires:{' '}
                            {new Date(item.expiresAt).toLocaleDateString([], {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit'
                            })}
                          </span>
                        )}
                        {item.lastRedeemedBy && (
                          <span className="text-emerald-400 font-semibold">
                            Last redeemed by @{item.lastRedeemedBy}
                            {item.lastRedeemedAt
                              ? ` · ${new Date(item.lastRedeemedAt).toLocaleDateString([], {
                                  month: 'short',
                                  day: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit'
                                })}`
                              : ''}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleToggle(item)}
                        className={`px-2.5 py-1.5 rounded-lg font-bold text-[11px] flex items-center gap-1 cursor-pointer transition disabled:opacity-50 ${
                          item.active
                            ? 'bg-slate-800 hover:bg-amber-500/20 text-slate-300 hover:text-amber-300 border border-slate-700'
                            : 'bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-300 border border-emerald-500/35'
                        }`}
                      >
                        <Power className="w-3 h-3" />
                        {item.active ? 'Disable' : 'Enable'}
                      </button>

                      {confirmDeleteId === item.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDelete(item.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-[11px] cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1.5 rounded-lg bg-slate-800 text-slate-300 font-semibold text-[11px] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteId(item.id)}
                          className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 border border-slate-800 cursor-pointer transition disabled:opacity-50"
                          title="Delete redeem code"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
