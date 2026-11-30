import { useState, useMemo } from 'react';
import {
  Database, Sparkles, Search, Users, CheckSquare, Square,
  Layers, Calendar, DollarSign, ShieldAlert, Lock, Edit3, Archive,
  ArchiveRestore, Trash2, Filter, Copy, Check, X, AlertCircle, CheckCircle2,
  Clock, SlidersHorizontal,
} from 'lucide-react';
import AdminSidebar from '../../components/admin/AdminSidebar';
import UserAvatar from '../../components/user/UserAvatar';
import { useAuth } from '../../context/AuthContext';
import { useBanking } from '../../context/BankingContext';
import { SIM_CATEGORIES, isSimulatedRecord } from '../../utils/transactionGenerator';

const VOLUME_PRESETS = [5, 10, 25, 50, 100];

const STATUS_MODES = [
  { id: 'realistic', label: 'Realistic Mix (84% Completed / 10% Pending / 6% Failed)' },
  { id: 'completed', label: 'All Completed (100% Completed)' },
  { id: 'pending_heavy', label: 'Review & QA Mix (60% Completed / 30% Pending / 10% Failed)' },
];

export default function AdminTransactionHistoryManagerPage() {
  const { users } = useAuth();
  const {
    accounts,
    transactions,
    generateSimulatedHistory,
    updateSimulatedTransaction,
    setSimulatedArchiveStatus,
    deleteSimulatedTransactions,
  } = useBanking();

  const registeredUsers = useMemo(
    () => users.filter((u) => u && u.role !== 'admin'),
    [users]
  );

  // ── Section A: User Search & Assignment State ────────────────────────────
  const [userSearch, setUserSearch] = useState('');
  const [assignMode, setAssignMode] = useState('single'); // 'single' | 'multi'
  const [selectedUserIds, setSelectedUserIds] = useState(() =>
    registeredUsers[0]?.id ? [registeredUsers[0].id] : []
  );
  const [copiedId, setCopiedId] = useState('');

  // ── Section B: Generator Config State ────────────────────────────────────
  const [volume, setVolume] = useState('15');
  const [batchLabel, setBatchLabel] = useState('');
  const [selectedCategories, setSelectedCategories] = useState(() =>
    SIM_CATEGORIES.map((c) => c.id)
  );
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    return d.toISOString().split('T')[0];
  });
  const [dateTo, setDateTo] = useState(() => new Date().toISOString().split('T')[0]);
  const [statusMode, setStatusMode] = useState('realistic');
  const [genError, setGenError] = useState('');
  const [genSuccess, setGenSuccess] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);

  // ── Section C: Records Manager & Filter State ────────────────────────────
  const [classTab, setClassTab] = useState('all'); // 'all' | 'sim_active' | 'sim_archived' | 'genuine'
  const [filterUserId, setFilterUserId] = useState('all');
  const [filterBatchId, setFilterBatchId] = useState('all');
  const [filterCategory, setFilterCategory] = useState('all');
  const [filterStatus, setFilterStatus] = useState('all');
  const [txSearch, setTxSearch] = useState('');
  const [checkedIds, setCheckedIds] = useState([]);
  const [mgrFeedback, setMgrFeedback] = useState('');
  const [mgrError, setMgrError] = useState('');

  // Edit Simulated Record Modal State
  const [editTx, setEditTx] = useState(null);
  const [editAmount, setEditAmount] = useState('');
  const [editStatus, setEditStatus] = useState('Completed');
  const [editTimestamp, setEditTimestamp] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editCounterpartyName, setEditCounterpartyName] = useState('');
  const [editCounterpartyAccount, setEditCounterpartyAccount] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editError, setEditError] = useState('');

  // Delete Confirmation Modal State
  const [deleteTarget, setDeleteTarget] = useState(null); // { ids: [], label: '' }

  // ── Derived Data ─────────────────────────────────────────────────────────
  const userById = useMemo(
    () => Object.fromEntries(users.map((u) => [u.id, u])),
    [users]
  );

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return registeredUsers;
    return registeredUsers.filter(
      (u) =>
        (u.name || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.id || '').toLowerCase().includes(q) ||
        (u.accountNo || u.account_no || '').toLowerCase().includes(q)
    );
  }, [registeredUsers, userSearch]);

  const effectiveSelectedIds = useMemo(() => {
    const validSet = new Set(registeredUsers.map((u) => u.id));
    const filtered = selectedUserIds.filter((id) => validSet.has(id));
    if (filtered.length > 0) return filtered;
    return registeredUsers[0]?.id ? [registeredUsers[0].id] : [];
  }, [registeredUsers, selectedUserIds]);

  const focusedUser = userById[effectiveSelectedIds[0]] || registeredUsers[0] || null;
  const targetUsersList = effectiveSelectedIds.map((id) => userById[id]).filter(Boolean);

  const getUserHistoryStats = (uid) => {
    if (!uid) return { total: 0, genuine: 0, simActive: 0, simArchived: 0, batches: [] };
    let genuine = 0;
    let simActive = 0;
    let simArchived = 0;
    const batchMap = new Map();

    transactions.forEach((tx) => {
      const sim = isSimulatedRecord(tx);
      const belongs = sim
        ? (tx.targetUserId ? tx.targetUserId === uid : (tx.senderId === uid || tx.recipientId === uid))
        : (tx.senderId === uid || tx.recipientId === uid);
      if (!belongs) return;

      if (sim) {
        if (tx.isArchived) simArchived++;
        else simActive++;
        if (tx.batchId) {
          const cur = batchMap.get(tx.batchId) || {
            batchId: tx.batchId,
            label: tx.batchLabel || tx.batchId,
            count: 0,
          };
          cur.count += 1;
          batchMap.set(tx.batchId, cur);
        }
      } else {
        genuine++;
      }
    });

    return {
      total: genuine + simActive + simArchived,
      genuine,
      simActive,
      simArchived,
      batches: Array.from(batchMap.values()),
    };
  };

  const focusedStats = getUserHistoryStats(focusedUser?.id);
  const focusedAcc = focusedUser
    ? accounts[focusedUser.id] || { checking: 0, savings: 0, loan: 0 }
    : { checking: 0, savings: 0, loan: 0 };

  // Global stats across all ledger rows
  const ledgerStats = useMemo(() => {
    let simActive = 0;
    let simArchived = 0;
    let genuine = 0;
    const batchMap = new Map();

    transactions.forEach((tx) => {
      if (isSimulatedRecord(tx)) {
        if (tx.isArchived) simArchived++;
        else simActive++;
        if (tx.batchId) {
          const cur = batchMap.get(tx.batchId) || {
            batchId: tx.batchId,
            batchLabel: tx.batchLabel || tx.batchId,
            count: 0,
          };
          cur.count += 1;
          batchMap.set(tx.batchId, cur);
        }
      } else {
        genuine++;
      }
    });

    return {
      total: transactions.length,
      simActive,
      simArchived,
      genuine,
      batches: Array.from(batchMap.values()),
    };
  }, [transactions]);

  // Filtered ledger table
  const filteredRecords = useMemo(() => {
    const q = txSearch.trim().toLowerCase();
    return transactions.filter((tx) => {
      const sim = isSimulatedRecord(tx);

      if (classTab === 'sim_active' && (!sim || tx.isArchived)) return false;
      if (classTab === 'sim_archived' && (!sim || !tx.isArchived)) return false;
      if (classTab === 'genuine' && sim) return false;

      if (filterUserId !== 'all') {
        const matchesUser = sim
          ? (tx.targetUserId ? tx.targetUserId === filterUserId : (tx.senderId === filterUserId || tx.recipientId === filterUserId))
          : (tx.senderId === filterUserId || tx.recipientId === filterUserId);
        if (!matchesUser) return false;
      }

      if (filterBatchId !== 'all' && tx.batchId !== filterBatchId) return false;
      if (filterCategory !== 'all' && tx.simCategory !== filterCategory && tx.category !== filterCategory) {
        return false;
      }
      if (filterStatus !== 'all' && tx.status !== filterStatus) return false;

      if (q) {
        const targetUid = tx.targetUserId || tx.senderId || tx.recipientId;
        const targetU = userById[targetUid];
        const haystack = [
          tx.id,
          tx.batchId,
          tx.batchLabel,
          tx.category,
          tx.senderName,
          tx.recipientName,
          tx.note,
          targetU?.name,
          targetU?.email,
          targetU?.id,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [transactions, classTab, filterUserId, filterBatchId, filterCategory, filterStatus, txSearch, userById]);

  const eligibleVisibleIds = useMemo(
    () => filteredRecords.filter(isSimulatedRecord).map((t) => t.id),
    [filteredRecords]
  );

  // ── Handlers ─────────────────────────────────────────────────────────────
  const handleToggleUserSelect = (uid) => {
    if (assignMode === 'single') {
      setSelectedUserIds([uid]);
      return;
    }
    setSelectedUserIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handleToggleCategory = (catId) => {
    setSelectedCategories((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId]
    );
  };

  const handleCopyId = (val) => {
    if (!val) return;
    navigator.clipboard?.writeText(val).catch(() => {});
    setCopiedId(val);
    setTimeout(() => setCopiedId(''), 1500);
  };

  const handleGenerate = async (e) => {
    e.preventDefault();
    setGenError('');
    setGenSuccess('');
    setIsGenerating(true);
    try {
      const result = await generateSimulatedHistory({
        targetUsers: targetUsersList,
        countPerUser: volume,
        categories: selectedCategories,
        dateFrom,
        dateTo,
        minAmount,
        maxAmount,
        statusMode,
        batchLabel,
      });
      setGenSuccess(
        `Generated ${result.records.length} simulated records across ${result.batches.length} batch${result.batches.length === 1 ? '' : 'es'}. Account balances untouched.`
      );
      setBatchLabel('');
      if (targetUsersList.length === 1) {
        setFilterUserId(targetUsersList[0].id);
      }
      setTimeout(() => setGenSuccess(''), 4500);
    } catch (err) {
      setGenError(err.message || 'Failed to generate simulated records.');
    } finally {
      setIsGenerating(false);
    }
  };

  const openEditModal = (tx) => {
    if (!isSimulatedRecord(tx)) return;
    const isCredit = tx.recipientId && tx.recipientId === tx.targetUserId;
    setEditTx(tx);
    setEditAmount(String(tx.amount));
    setEditStatus(tx.status || 'Completed');
    setEditTimestamp(tx.timestamp || '');
    setEditCategory(tx.category || 'Deposits');
    setEditCounterpartyName(isCredit ? (tx.senderName || '') : (tx.recipientName || ''));
    setEditCounterpartyAccount(isCredit ? (tx.senderAccount || '') : (tx.recipientAccount || ''));
    setEditNote(tx.note || '');
    setEditError('');
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    setEditError('');
    if (!editTx) return;
    try {
      await updateSimulatedTransaction(editTx.id, {
        amount: editAmount,
        status: editStatus,
        timestamp: editTimestamp,
        category: editCategory,
        counterpartyName: editCounterpartyName,
        counterpartyAccount: editCounterpartyAccount,
        note: editNote,
      });
      setEditTx(null);
      setMgrFeedback(`Updated simulated record ${editTx.id}.`);
      setTimeout(() => setMgrFeedback(''), 3000);
    } catch (err) {
      setEditError(err.message || 'Could not update simulated record.');
    }
  };

  const handleArchiveAction = async (ids, archived) => {
    setMgrError('');
    try {
      const count = await setSimulatedArchiveStatus(ids, archived);
      setCheckedIds((prev) => prev.filter((id) => !ids.includes(id)));
      setMgrFeedback(`${archived ? 'Archived' : 'Restored'} ${count} simulated record(s).`);
      setTimeout(() => setMgrFeedback(''), 3000);
    } catch (err) {
      setMgrError(err.message || 'Archive action failed.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget?.ids?.length) return;
    setMgrError('');
    try {
      const count = await deleteSimulatedTransactions(deleteTarget.ids);
      setCheckedIds((prev) => prev.filter((id) => !deleteTarget.ids.includes(id)));
      if (filterBatchId !== 'all') {
        const stillHasBatch = transactions.some(
          (t) => t.batchId === filterBatchId && !deleteTarget.ids.includes(t.id)
        );
        if (!stillHasBatch) setFilterBatchId('all');
      }
      setDeleteTarget(null);
      setMgrFeedback(`Deleted ${count} simulated record(s). Genuine balances intact.`);
      setTimeout(() => setMgrFeedback(''), 3500);
    } catch (err) {
      setMgrError(err.message || 'Delete failed.');
      setDeleteTarget(null);
    }
  };

  const toggleCheck = (id) => {
    setCheckedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const checkedEligibleIds = checkedIds.filter((id) => {
    const found = transactions.find((t) => t.id === id);
    return found && isSimulatedRecord(found);
  });

  return (
    <div className="flex flex-col md:flex-row bg-[#0D0F14] min-h-screen text-white font-sans pb-16 md:pb-0">
      <AdminSidebar />

      <main className="flex-1 p-4 sm:p-8 overflow-y-auto space-y-6 min-w-0">
        {/* ══ PAGE HEADER ═══════════════════════════════════════════════════ */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-6 border-b border-[#262626]">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-center gap-2.5 flex-wrap">
              <Database className="text-[#CAFF33] shrink-0" size={22} />
              Transaction History Manager
              <span className="bg-[#CAFF33]/10 text-[#CAFF33] border border-[#CAFF33]/30 text-[10px] px-2.5 py-0.5 rounded font-mono uppercase">
                Simulation Engine
              </span>
            </h1>
            <p className="text-xs sm:text-sm text-[#8A8A8A] mt-1">
              Generate, assign, filter, edit, archive, and clean up simulated testing histories per registered user.
              <span className="text-[#CAFF33]/90 font-medium"> Never alters actual account balances.</span>
            </p>
          </div>

          <div className="flex items-center gap-2 bg-[#1A1A1A] border border-[#262626] px-3.5 py-2 rounded-lg text-[11px] font-mono text-[#A1A1A1] shrink-0">
            <ShieldAlert size={14} className="text-[#F5A623]" />
            <span>Simulated records tagged permanently (`sim_...`)</span>
          </div>
        </div>

        {/* ══ SUMMARY KPIS ══════════════════════════════════════════════════ */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <SummaryCard label="Total Ledger" value={ledgerStats.total} sub="All classifications" />
          <SummaryCard label="Simulated (Active)" value={ledgerStats.simActive} sub={`${ledgerStats.batches.length} batches`} accent="amber" />
          <SummaryCard label="Simulated (Archived)" value={ledgerStats.simArchived} sub="Hidden from user UI" accent="muted" />
          <SummaryCard label="Genuine (Protected)" value={ledgerStats.genuine} sub="Locked read-only" accent="lime" />
        </div>

        {/* ══ WORKSPACE GRID: USER ASSIGNMENT + GENERATOR CONFIG ════════════ */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* LEFT: TARGETED USER ASSIGNMENT (5 cols) */}
          <div className="xl:col-span-5 bg-[#1A1A1A] border border-[#262626] rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Users size={17} className="text-[#CAFF33]" />
                <h2 className="text-sm font-bold text-white">Targeted User Assignment</h2>
              </div>

              <div className="flex items-center bg-[#121212] border border-[#2A2A2A] rounded-lg p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setAssignMode('single');
                    if (effectiveSelectedIds[0]) setSelectedUserIds([effectiveSelectedIds[0]]);
                  }}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                    assignMode === 'single' ? 'bg-[#CAFF33] text-[#111] font-semibold' : 'text-[#888] hover:text-white'
                  }`}
                >
                  Single User
                </button>
                <button
                  type="button"
                  onClick={() => setAssignMode('multi')}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                    assignMode === 'multi' ? 'bg-[#CAFF33] text-[#111] font-semibold' : 'text-[#888] hover:text-white'
                  }`}
                >
                  Multi-User
                </button>
              </div>
            </div>

            {/* Search registered users */}
            <div className="relative">
              <Search size={14} className="absolute left-3.5 top-3 text-[#777]" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search by name, email, account no, or user ID..."
                className="w-full bg-[#111] border border-[#2A2A2A] focus:border-[#CAFF33] rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder:text-[#555] outline-none"
              />
            </div>

            {assignMode === 'multi' && (
              <div className="flex items-center justify-between text-[11px] text-[#888]">
                <span>
                  Selected: <strong className="text-[#CAFF33] font-mono">{targetUsersList.length}</strong> user(s)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedUserIds(filteredUsers.map((u) => u.id))}
                    className="text-[#CAFF33] hover:underline"
                  >
                    Select filtered
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedUserIds([])}
                    className="text-[#777] hover:text-white"
                  >
                    Clear
                  </button>
                </div>
              </div>
            )}

            {/* Scrollable User Directory */}
            <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
              {filteredUsers.length === 0 ? (
                <p className="text-xs text-[#666] text-center py-6">No matching registered users.</p>
              ) : (
                filteredUsers.map((u) => {
                  const isSel = effectiveSelectedIds.includes(u.id);
                  const stats = getUserHistoryStats(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => handleToggleUserSelect(u.id)}
                      className={`w-full flex items-center gap-3 p-2.5 rounded-lg border text-left transition-all ${
                        isSel
                          ? 'bg-[#CAFF33]/10 border-[#CAFF33]/40'
                          : 'bg-[#141414] border-[#242424] hover:border-[#363636]'
                      }`}
                    >
                      {assignMode === 'multi' && (
                        <span className="text-[#CAFF33] shrink-0">
                          {isSel ? <CheckSquare size={15} /> : <Square size={15} className="text-[#555]" />}
                        </span>
                      )}
                      <UserAvatar user={u} size="sm" />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-white truncate">{u.name}</p>
                        <p className="text-[10px] text-[#8A8A8A] truncate">{u.email}</p>
                        <p className="text-[9px] text-[#5E6A58] font-mono truncate">
                          ID: {u.id} · {u.accountNo}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="inline-block text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#222] text-[#F5A623]">
                          {stats.simActive + stats.simArchived} sim
                        </span>
                        <p className="text-[9px] text-[#666] font-mono mt-0.5">{stats.genuine} real</p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Selected User Profile Summary & Existing History Overview */}
            {focusedUser && (
              <div className="bg-[#121418] border border-[#262626] rounded-lg p-3.5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserAvatar user={focusedUser} size="md" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white flex items-center gap-1.5 truncate">
                        {focusedUser.name}
                        <span className={`text-[9px] px-1.5 py-0.5 rounded font-mono ${
                          focusedUser.status === 'Active'
                            ? 'bg-[#CAFF33]/15 text-[#CAFF33]'
                            : 'bg-[#FF5555]/15 text-[#FF5555]'
                        }`}>
                          {focusedUser.status || 'Active'}
                        </span>
                      </p>
                      <p className="text-[11px] text-[#8A8A8A] truncate">{focusedUser.email}</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setFilterUserId(focusedUser.id)}
                    className="text-[10px] px-2 py-1 rounded bg-[#222] hover:bg-[#CAFF33] hover:text-[#111] text-[#CAFF33] font-medium transition-colors shrink-0"
                  >
                    Filter Table
                  </button>
                </div>

                {/* User ID + Account Number Identification */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[10px] font-mono">
                  <div className="flex items-center justify-between bg-[#1A1A1A] border border-[#262626] px-2.5 py-1.5 rounded">
                    <span className="truncate text-[#AAA]">ID: {focusedUser.id}</span>
                    <button
                      type="button"
                      onClick={() => handleCopyId(focusedUser.id)}
                      className="text-[#666] hover:text-[#CAFF33] ml-1 shrink-0"
                      title="Copy User ID"
                    >
                      {copiedId === focusedUser.id ? <Check size={11} className="text-[#CAFF33]" /> : <Copy size={11} />}
                    </button>
                  </div>
                  <div className="bg-[#1A1A1A] border border-[#262626] px-2.5 py-1.5 rounded text-[#AAA] truncate">
                    Acc: {focusedUser.accountNo}
                  </div>
                </div>

                {/* Read-only Real Balances */}
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#222] text-[10px]">
                  <div>
                    <span className="text-[#666] block">Checking (Real)</span>
                    <span className="font-mono font-bold text-[#CAFF33]">
                      ${(focusedAcc.checking || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#666] block">Savings (Real)</span>
                    <span className="font-mono font-bold text-white">
                      ${(focusedAcc.savings || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#666] block">Loan (Real)</span>
                    <span className="font-mono font-bold text-[#FF5555]">
                      ${(focusedAcc.loan || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                </div>

                {/* Existing Transaction-History Overview */}
                <div className="grid grid-cols-4 gap-1.5 pt-2 border-t border-[#222] text-center">
                  <div className="bg-[#1A1A1A] rounded p-1.5">
                    <p className="text-xs font-bold font-mono text-white">{focusedStats.total}</p>
                    <p className="text-[9px] text-[#666]">Total Tx</p>
                  </div>
                  <div className="bg-[#1A1A1A] rounded p-1.5">
                    <p className="text-xs font-bold font-mono text-[#CAFF33]">{focusedStats.genuine}</p>
                    <p className="text-[9px] text-[#666]">Genuine</p>
                  </div>
                  <div className="bg-[#1A1A1A] rounded p-1.5">
                    <p className="text-xs font-bold font-mono text-[#F5A623]">{focusedStats.simActive}</p>
                    <p className="text-[9px] text-[#666]">Sim Active</p>
                  </div>
                  <div className="bg-[#1A1A1A] rounded p-1.5">
                    <p className="text-xs font-bold font-mono text-[#888]">{focusedStats.simArchived}</p>
                    <p className="text-[9px] text-[#666]">Archived</p>
                  </div>
                </div>

                {focusedStats.batches.length > 0 && (
                  <div className="text-[10px] text-[#888]">
                    <span className="text-[#666] block mb-1 font-mono uppercase">Assigned Batches ({focusedStats.batches.length}):</span>
                    <div className="flex flex-wrap gap-1">
                      {focusedStats.batches.slice(0, 5).map((b) => (
                        <button
                          key={b.batchId}
                          type="button"
                          onClick={() => {
                            setFilterUserId(focusedUser.id);
                            setFilterBatchId(b.batchId);
                          }}
                          className="px-2 py-0.5 rounded bg-[#222] hover:bg-[#2C2C2C] text-[#CCC] border border-[#333] font-mono"
                        >
                          {b.label} ({b.count})
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* RIGHT: TRANSACTION GENERATION CONFIGURATION (7 cols) */}
          <form onSubmit={handleGenerate} className="xl:col-span-7 bg-[#1A1A1A] border border-[#262626] rounded-xl p-4 sm:p-5 space-y-5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <SlidersHorizontal size={17} className="text-[#CAFF33]" />
                <h2 className="text-sm font-bold text-white">Transaction Generation Configuration</h2>
              </div>
              <span className="text-[10px] font-mono text-[#888]">
                Appends new batches · Preserves prior records
              </span>
            </div>

            {genError && (
              <div className="flex items-center gap-2 bg-[#FF5555]/10 border border-[#FF5555]/30 text-[#FF5555] p-3 rounded-lg text-xs">
                <AlertCircle size={15} className="shrink-0" /> {genError}
              </div>
            )}

            {genSuccess && (
              <div className="flex items-center gap-2 bg-[#CAFF33]/10 border border-[#CAFF33]/30 text-[#CAFF33] p-3 rounded-lg text-xs">
                <CheckCircle2 size={15} className="shrink-0" /> {genSuccess}
              </div>
            )}

            {/* Volume & Batch Tag */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] font-mono text-[#8A8A8A] mb-1.5">
                  Records Per User (Batch Volume: 1–200)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="1"
                    max="200"
                    value={volume}
                    onChange={(e) => setVolume(e.target.value)}
                    required
                    className="w-24 bg-[#111] border border-[#2A2A2A] focus:border-[#CAFF33] rounded-lg px-3 py-2 text-sm font-mono font-bold text-white outline-none"
                  />
                  <div className="flex items-center gap-1 flex-wrap">
                    {VOLUME_PRESETS.map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setVolume(String(n))}
                        className={`px-2.5 py-1.5 rounded-md text-xs font-mono border transition-colors ${
                          Number(volume) === n
                            ? 'bg-[#CAFF33]/15 border-[#CAFF33]/40 text-[#CAFF33] font-bold'
                            : 'bg-[#141414] border-[#262626] text-[#888] hover:text-white'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-mono text-[#8A8A8A] mb-1.5">
                  Batch Label / Tag (Optional)
                </label>
                <input
                  type="text"
                  value={batchLabel}
                  onChange={(e) => setBatchLabel(e.target.value)}
                  placeholder="e.g. Demo Q4 Activity, VIP Onboarding"
                  maxLength={40}
                  className="w-full bg-[#111] border border-[#2A2A2A] focus:border-[#CAFF33] rounded-lg px-3 py-2 text-xs text-white placeholder:text-[#555] outline-none"
                />
              </div>
            </div>

            {/* Transaction Categories (All 9 Categories) */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-[11px] font-mono text-[#8A8A8A]">
                  Transaction Categories ({selectedCategories.length}/{SIM_CATEGORIES.length} selected)
                </label>
                <div className="flex items-center gap-3 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSelectedCategories(SIM_CATEGORIES.map((c) => c.id))}
                    className="text-[#CAFF33] hover:underline"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedCategories([])}
                    className="text-[#777] hover:text-white"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {SIM_CATEGORIES.map((cat) => {
                  const active = selectedCategories.includes(cat.id);
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => handleToggleCategory(cat.id)}
                      className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-left text-xs transition-all ${
                        active
                          ? 'bg-[#CAFF33]/12 border-[#CAFF33]/40 text-white font-medium'
                          : 'bg-[#141414] border-[#252525] text-[#777] hover:text-[#CCC]'
                      }`}
                    >
                      <span className="truncate">{cat.label}</span>
                      <span className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded ${
                        cat.direction === 'credit'
                          ? 'bg-[#CAFF33]/15 text-[#CAFF33]'
                          : cat.direction === 'debit'
                            ? 'bg-[#FF5555]/15 text-[#FF5555]'
                            : 'bg-sky-400/15 text-sky-300'
                      }`}>
                        {cat.direction === 'mixed' ? 'IN/OUT' : cat.direction === 'credit' ? 'CR' : 'DR'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Amount Range, Date Window, Status Mix */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[10px] font-mono text-[#8A8A8A] mb-1">Min Amount ($ Optional)</label>
                <div className="relative">
                  <DollarSign size={12} className="absolute left-2.5 top-2.5 text-[#666]" />
                  <input
                    type="number"
                    min="0.5"
                    step="0.01"
                    placeholder="Auto"
                    value={minAmount}
                    onChange={(e) => setMinAmount(e.target.value)}
                    className="w-full bg-[#111] border border-[#2A2A2A] focus:border-[#CAFF33] rounded-lg pl-7 pr-2 py-2 text-xs font-mono text-white placeholder:text-[#555] outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-mono text-[#8A8A8A] mb-1">Max Amount ($ Optional)</label>
                <div className="relative">
                  <DollarSign size={12} className="absolute left-2.5 top-2.5 text-[#666]" />
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    placeholder="Auto"
                    value={maxAmount}
                    onChange={(e) => setMaxAmount(e.target.value)}
                    className="w-full bg-[#111] border border-[#2A2A2A] focus:border-[#CAFF33] rounded-lg pl-7 pr-2 py-2 text-xs font-mono text-white placeholder:text-[#555] outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-mono text-[#8A8A8A] mb-1">From Date</label>
                <div className="relative">
                  <Calendar size={12} className="absolute left-2.5 top-2.5 text-[#666]" />
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    className="w-full bg-[#111] border border-[#2A2A2A] focus:border-[#CAFF33] rounded-lg pl-7 pr-2 py-2 text-xs font-mono text-white outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-mono text-[#8A8A8A] mb-1">To Date</label>
                <div className="relative">
                  <Calendar size={12} className="absolute left-2.5 top-2.5 text-[#666]" />
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    className="w-full bg-[#111] border border-[#2A2A2A] focus:border-[#CAFF33] rounded-lg pl-7 pr-2 py-2 text-xs font-mono text-white outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
              <div>
                <label className="block text-[11px] font-mono text-[#8A8A8A] mb-1.5">
                  Status Distribution
                </label>
                <select
                  value={statusMode}
                  onChange={(e) => setStatusMode(e.target.value)}
                  className="w-full bg-[#111] border border-[#2A2A2A] focus:border-[#CAFF33] rounded-lg px-3 py-2 text-xs text-white outline-none"
                >
                  {STATUS_MODES.map((m) => (
                    <option key={m.id} value={m.id}>{m.label}</option>
                  ))}
                </select>
              </div>

              <button
                type="submit"
                disabled={isGenerating || targetUsersList.length === 0 || selectedCategories.length === 0}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-5 rounded-lg bg-[#CAFF33] hover:bg-[#b8e820] disabled:opacity-40 text-[#111] text-xs sm:text-sm font-bold transition-all shadow-lg shadow-[#CAFF33]/10"
              >
                <Sparkles size={15} />
                {isGenerating
                  ? 'Generating...'
                  : `Generate ${(parseInt(volume, 10) || 0) * targetUsersList.length} Simulated Records`}
              </button>
            </div>
          </form>
        </div>

        {/* ══ RECORDS CLASSIFICATION MANAGER & CLEANUP TABLE ════════════════ */}
        <section className="bg-[#1A1A1A] border border-[#262626] rounded-xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-[#262626] space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Layers size={17} className="text-[#CAFF33]" />
                  Generated & Ledger Records Manager
                </h2>
                <p className="text-xs text-[#8A8A8A]">
                  Edit, archive, or delete <strong className="text-[#F5A623]">Simulated</strong> records. Genuine financial ledger rows are permanently locked.
                </p>
              </div>

              {/* Classification Tabs */}
              <div className="flex items-center gap-1.5 flex-wrap">
                {[
                  { id: 'all', label: `All (${ledgerStats.total})` },
                  { id: 'sim_active', label: `Simulated Active (${ledgerStats.simActive})` },
                  { id: 'sim_archived', label: `Archived Sim (${ledgerStats.simArchived})` },
                  { id: 'genuine', label: `Genuine Protected (${ledgerStats.genuine})` },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setClassTab(tab.id);
                      setCheckedIds([]);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      classTab === tab.id
                        ? 'bg-[#CAFF33] text-[#111] font-semibold'
                        : 'bg-[#121212] border border-[#282828] text-[#888] hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Filters Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              <div className="relative">
                <Search size={13} className="absolute left-3 top-2.5 text-[#666]" />
                <input
                  type="text"
                  value={txSearch}
                  onChange={(e) => setTxSearch(e.target.value)}
                  placeholder="Search ID, batch, user, note..."
                  className="w-full bg-[#111] border border-[#2A2A2A] focus:border-[#CAFF33] rounded-lg pl-8 pr-3 py-2 text-xs text-white placeholder:text-[#555] outline-none"
                />
              </div>

              <select
                value={filterUserId}
                onChange={(e) => setFilterUserId(e.target.value)}
                className="bg-[#111] border border-[#2A2A2A] rounded-lg px-3 py-2 text-xs text-white outline-none"
              >
                <option value="all">All Registered Users</option>
                {registeredUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.accountNo})
                  </option>
                ))}
              </select>

              <select
                value={filterBatchId}
                onChange={(e) => setFilterBatchId(e.target.value)}
                className="bg-[#111] border border-[#2A2A2A] rounded-lg px-3 py-2 text-xs text-white outline-none"
              >
                <option value="all">All Simulation Batches ({ledgerStats.batches.length})</option>
                {ledgerStats.batches.map((b) => (
                  <option key={b.batchId} value={b.batchId}>
                    {b.batchLabel} ({b.count})
                  </option>
                ))}
              </select>

              <select
                value={filterCategory}
                onChange={(e) => setFilterCategory(e.target.value)}
                className="bg-[#111] border border-[#2A2A2A] rounded-lg px-3 py-2 text-xs text-white outline-none"
              >
                <option value="all">All Categories</option>
                {SIM_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </select>

              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="bg-[#111] border border-[#2A2A2A] rounded-lg px-3 py-2 text-xs text-white outline-none"
              >
                <option value="all">All Statuses</option>
                <option value="Completed">Completed</option>
                <option value="Pending">Pending</option>
                <option value="Failed">Failed</option>
              </select>
            </div>

            {/* Bulk / Batch Action Controls & Feedback */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2 flex-wrap">
                {eligibleVisibleIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setCheckedIds(
                        checkedEligibleIds.length === eligibleVisibleIds.length ? [] : eligibleVisibleIds
                      )
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-[#141414] border border-[#2A2A2A] hover:border-[#CAFF33]/40 text-[11px] text-[#CCC] flex items-center gap-1.5"
                  >
                    {checkedEligibleIds.length === eligibleVisibleIds.length && eligibleVisibleIds.length > 0
                      ? <CheckSquare size={13} className="text-[#CAFF33]" />
                      : <Square size={13} />}
                    {checkedEligibleIds.length > 0
                      ? `${checkedEligibleIds.length} Selected`
                      : `Select Eligible (${eligibleVisibleIds.length})`}
                  </button>
                )}

                {checkedEligibleIds.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleArchiveAction(checkedEligibleIds, true)}
                      className="px-2.5 py-1.5 rounded-lg bg-[#222] hover:bg-[#2C2C2C] border border-[#333] text-[11px] text-white flex items-center gap-1"
                    >
                      <Archive size={12} /> Archive ({checkedEligibleIds.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => handleArchiveAction(checkedEligibleIds, false)}
                      className="px-2.5 py-1.5 rounded-lg bg-[#222] hover:bg-[#2C2C2C] border border-[#333] text-[11px] text-[#CAFF33] flex items-center gap-1"
                    >
                      <ArchiveRestore size={12} /> Restore
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDeleteTarget({
                          ids: checkedEligibleIds,
                          label: `${checkedEligibleIds.length} selected simulated records`,
                        })
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-[#FF5555]/10 hover:bg-[#FF5555] border border-[#FF5555]/30 text-[#FF5555] hover:text-white text-[11px] font-semibold flex items-center gap-1 transition-colors"
                    >
                      <Trash2 size={12} /> Delete ({checkedEligibleIds.length})
                    </button>
                  </>
                )}

                {filterBatchId !== 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      const batchIds = transactions
                        .filter((t) => isSimulatedRecord(t) && t.batchId === filterBatchId)
                        .map((t) => t.id);
                      if (batchIds.length > 0) {
                        setDeleteTarget({
                          ids: batchIds,
                          label: `entire batch (${batchIds.length} simulated records)`,
                        });
                      }
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-[#FF5555]/10 hover:bg-[#FF5555] border border-[#FF5555]/30 text-[#FF5555] hover:text-white text-[11px] font-semibold flex items-center gap-1 transition-colors"
                  >
                    <Trash2 size={12} /> Delete Filtered Batch
                  </button>
                )}
              </div>

              <span className="text-xs font-mono text-[#777]">
                Showing <strong className="text-[#CAFF33]">{filteredRecords.length}</strong> records
              </span>
            </div>

            {mgrFeedback && (
              <div className="flex items-center gap-2 bg-[#CAFF33]/10 border border-[#CAFF33]/30 text-[#CAFF33] px-3 py-2 rounded-lg text-xs">
                <CheckCircle2 size={14} /> {mgrFeedback}
              </div>
            )}
            {mgrError && (
              <div className="flex items-center gap-2 bg-[#FF5555]/10 border border-[#FF5555]/30 text-[#FF5555] px-3 py-2 rounded-lg text-xs">
                <AlertCircle size={14} /> {mgrError}
              </div>
            )}
          </div>

          {/* Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#262626] bg-[#141414] text-[#8A8A8A] uppercase font-mono">
                  <th className="py-3.5 px-3 w-8" />
                  <th className="py-3.5 px-3">Tx ID / Date / Batch</th>
                  <th className="py-3.5 px-3">Classification</th>
                  <th className="py-3.5 px-3">Assigned User</th>
                  <th className="py-3.5 px-3">Category & Counterparty</th>
                  <th className="py-3.5 px-3 text-right">Amount</th>
                  <th className="py-3.5 px-3 text-center">Status</th>
                  <th className="py-3.5 px-3 text-right">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222]">
                {filteredRecords.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="text-center py-14 text-[#666]">
                      <Filter size={28} className="mx-auto mb-2 opacity-30" />
                      No transaction records match the active filters.
                    </td>
                  </tr>
                ) : (
                  filteredRecords.slice(0, 150).map((tx) => {
                    const sim = isSimulatedRecord(tx);
                    const uid = tx.targetUserId || tx.senderId || tx.recipientId;
                    const assignedUser = userById[uid];
                    const isCredit = tx.type === 'deposit' || (sim && tx.recipientId === uid);
                    const isChecked = checkedIds.includes(tx.id);

                    return (
                      <tr
                        key={tx.id}
                        className={`transition-colors ${
                          tx.isArchived ? 'opacity-55 bg-[#121212]' : 'hover:bg-[#202020]'
                        }`}
                      >
                        <td className="py-3.5 px-3">
                          {sim ? (
                            <button
                              type="button"
                              onClick={() => toggleCheck(tx.id)}
                              className="text-[#CAFF33]"
                              aria-label="Select simulated record"
                            >
                              {isChecked ? <CheckSquare size={15} /> : <Square size={15} className="text-[#555]" />}
                            </button>
                          ) : (
                            <span title="Genuine record — locked">
                              <Lock size={13} className="text-[#444]" />
                            </span>
                          )}
                        </td>

                        <td className="py-3.5 px-3">
                          <p className={`font-mono font-semibold truncate max-w-[155px] ${sim ? 'text-[#F5A623]' : 'text-[#CAFF33]'}`}>
                            {tx.id}
                          </p>
                          <p className="text-[10px] text-[#777] flex items-center gap-1 mt-0.5">
                            <Clock size={10} /> {tx.timestamp}
                          </p>
                          {tx.batchLabel && (
                            <span className="inline-block mt-1 text-[9px] font-mono px-1.5 py-0.5 rounded bg-[#222] text-[#AAA]">
                              {tx.batchLabel}
                            </span>
                          )}
                        </td>

                        <td className="py-3.5 px-3">
                          {sim ? (
                            tx.isArchived ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#2A2A2A] border border-[#444] text-[#BBB] text-[10px] font-mono font-semibold">
                                <Archive size={10} /> ARCHIVED SIM
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#F5A623]/12 border border-[#F5A623]/30 text-[#F5A623] text-[10px] font-mono font-semibold">
                                <Sparkles size={10} /> SIMULATED
                              </span>
                            )
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#CAFF33]/10 border border-[#CAFF33]/30 text-[#CAFF33] text-[10px] font-mono font-semibold">
                              <Lock size={10} /> GENUINE
                            </span>
                          )}
                        </td>

                        <td className="py-3.5 px-3">
                          {assignedUser ? (
                            <div>
                              <p className="font-medium text-white truncate max-w-[140px]">{assignedUser.name}</p>
                              <p className="text-[10px] text-[#777] truncate max-w-[140px]">{assignedUser.email}</p>
                              <p className="text-[9px] text-[#555] font-mono truncate max-w-[140px]">{assignedUser.id}</p>
                            </div>
                          ) : (
                            <span className="text-[#666] font-mono">{uid || '—'}</span>
                          )}
                        </td>

                        <td className="py-3.5 px-3">
                          <span className="inline-block px-2 py-0.5 rounded bg-[#252525] border border-[#333] text-[10px] font-mono text-white mb-1">
                            {tx.category}
                          </span>
                          <p className="text-[11px] text-[#CCC] truncate max-w-[180px]">
                            {isCredit ? `From ${tx.senderName}` : `To ${tx.recipientName}`}
                          </p>
                          <p className="text-[10px] text-[#666] italic truncate max-w-[180px]">{tx.note}</p>
                        </td>

                        <td className={`py-3.5 px-3 text-right font-mono font-bold ${isCredit ? 'text-[#CAFF33]' : 'text-[#FF5555]'}`}>
                          {isCredit ? '+' : '-'}${parseFloat(tx.amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        </td>

                        <td className="py-3.5 px-3 text-center">
                          <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-medium border ${
                            tx.status === 'Completed'
                              ? 'bg-[#CAFF33]/10 border-[#CAFF33]/30 text-[#CAFF33]'
                              : tx.status === 'Failed'
                                ? 'bg-[#FF5555]/10 border-[#FF5555]/30 text-[#FF5555]'
                                : 'bg-[#F5A623]/10 border-[#F5A623]/30 text-[#F5A623]'
                          }`}>
                            {tx.status}
                          </span>
                        </td>

                        <td className="py-3.5 px-3 text-right">
                          {sim ? (
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditModal(tx)}
                                title="Edit simulated record"
                                className="p-1.5 rounded bg-[#242424] hover:bg-[#CAFF33] text-[#CCC] hover:text-[#111] transition-colors"
                              >
                                <Edit3 size={12} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleArchiveAction([tx.id], !tx.isArchived)}
                                title={tx.isArchived ? 'Restore record' : 'Archive record'}
                                className="p-1.5 rounded bg-[#242424] hover:bg-sky-500 text-[#CCC] hover:text-white transition-colors"
                              >
                                {tx.isArchived ? <ArchiveRestore size={12} /> : <Archive size={12} />}
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget({ ids: [tx.id], label: `record ${tx.id}` })}
                                title="Delete simulated record"
                                className="p-1.5 rounded bg-[#FF5555]/10 hover:bg-[#FF5555] text-[#FF5555] hover:text-white transition-colors"
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[#555]">
                              <Lock size={11} /> Locked
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      {/* ══ EDIT SIMULATED RECORD MODAL ═════════════════════════════════════ */}
      {editTx && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setEditTx(null)}
        >
          <div
            className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-xl w-full max-w-md p-5 sm:p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Edit3 size={16} className="text-[#CAFF33]" /> Edit Simulated Record
                </h3>
                <p className="text-[10px] font-mono text-[#F5A623] mt-0.5">
                  {editTx.id} · Zero impact on real account balance
                </p>
              </div>
              <button type="button" onClick={() => setEditTx(null)} className="text-[#777] hover:text-white">
                <X size={16} />
              </button>
            </div>

            {editError && (
              <div className="bg-[#FF5555]/10 border border-[#FF5555]/30 text-[#FF5555] p-2.5 rounded-lg text-xs">
                {editError}
              </div>
            )}

            <form onSubmit={handleSaveEdit} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-mono text-[#888] mb-1">Amount ($ USD)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                    required
                    className="w-full bg-[#111] border border-[#2A2A2A] focus:border-[#CAFF33] rounded-lg px-3 py-2 text-xs font-mono text-white outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono text-[#888] mb-1">Status</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value)}
                    className="w-full bg-[#111] border border-[#2A2A2A] focus:border-[#CAFF33] rounded-lg px-3 py-2 text-xs text-white outline-none"
                  >
                    <option value="Completed">Completed</option>
                    <option value="Pending">Pending</option>
                    <option value="Failed">Failed</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-mono text-[#888] mb-1">Category</label>
                  <select
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value)}
                    className="w-full bg-[#111] border border-[#2A2A2A] focus:border-[#CAFF33] rounded-lg px-3 py-2 text-xs text-white outline-none"
                  >
                    {SIM_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.categoryLabel}>{c.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-mono text-[#888] mb-1">Timestamp</label>
                  <input
                    type="text"
                    value={editTimestamp}
                    onChange={(e) => setEditTimestamp(e.target.value)}
                    placeholder="YYYY-MM-DD HH:mm"
                    required
                    className="w-full bg-[#111] border border-[#2A2A2A] focus:border-[#CAFF33] rounded-lg px-3 py-2 text-xs font-mono text-white outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-mono text-[#888] mb-1">Counterparty Name</label>
                  <input
                    type="text"
                    value={editCounterpartyName}
                    onChange={(e) => setEditCounterpartyName(e.target.value)}
                    required
                    className="w-full bg-[#111] border border-[#2A2A2A] focus:border-[#CAFF33] rounded-lg px-3 py-2 text-xs text-white outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono text-[#888] mb-1">Counterparty Account</label>
                  <input
                    type="text"
                    value={editCounterpartyAccount}
                    onChange={(e) => setEditCounterpartyAccount(e.target.value)}
                    className="w-full bg-[#111] border border-[#2A2A2A] focus:border-[#CAFF33] rounded-lg px-3 py-2 text-xs font-mono text-white outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-mono text-[#888] mb-1">Transaction Note</label>
                <input
                  type="text"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  className="w-full bg-[#111] border border-[#2A2A2A] focus:border-[#CAFF33] rounded-lg px-3 py-2 text-xs text-white outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#262626]">
                <button
                  type="button"
                  onClick={() => setEditTx(null)}
                  className="px-4 py-2 text-xs text-[#888] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-[#CAFF33] hover:bg-[#b8e820] text-[#111] text-xs font-bold"
                >
                  Save Simulated Record
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ══ DELETE CONFIRMATION MODAL ═══════════════════════════════════════ */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            className="bg-[#1A1A1A] border border-[#FF5555]/40 rounded-xl w-full max-w-sm p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-lg bg-[#FF5555]/15 text-[#FF5555]">
                <Trash2 size={18} />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Delete Simulated Data</h3>
                <p className="text-[11px] text-[#888]">Genuine financial records & balances will not be touched.</p>
              </div>
            </div>
            <p className="text-xs text-[#CCC]">
              Permanently delete <strong className="text-white">{deleteTarget.label}</strong>?
            </p>
            <div className="flex gap-2 justify-end pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#333] text-xs text-[#999] hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-lg bg-[#FF5555] hover:bg-[#ff3b3b] text-white text-xs font-bold"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SummaryCard({ label, value, sub, accent = 'default' }) {
  const valueClass =
    accent === 'lime'
      ? 'text-[#CAFF33]'
      : accent === 'amber'
        ? 'text-[#F5A623]'
        : accent === 'muted'
          ? 'text-[#999]'
          : 'text-white';

  return (
    <div className="bg-[#1A1A1A] border border-[#262626] rounded-xl p-4">
      <p className="text-[10px] font-mono uppercase tracking-wider text-[#777]">{label}</p>
      <p className={`text-2xl font-bold font-mono mt-1 ${valueClass}`}>{value}</p>
      <p className="text-[10px] text-[#555] mt-0.5">{sub}</p>
    </div>
  );
}
