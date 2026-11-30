import React, { createContext, useContext, useState, useEffect } from 'react';
import { useAuth } from './AuthContext';
import { supabase, IS_MOCK_ENV } from '../lib/supabase';
import { dispatchRollback } from '../lib/rollback';
import { dispatchSuccess } from '../lib/success';
import {
  generateLuhnCardNumber,
  generateCardExpiry,
  generateCardCvv,
} from '../utils/virtualCardUtils';
import {
  getFundingSource,
  sanitizeTxForUser,
} from '../utils/transactionDisplay';
import {
  isSimulatedRecord,
  generateSimulatedBatch,
} from '../utils/transactionGenerator';

const BankingContext = createContext();

const FAILURE_REASONS = [
  'Network timeout — please retry.',
  'Insufficient funds in vault.',
  'Security hold — transaction under review.',
  'Recipient account temporarily restricted.',
  'Anti-fraud system flagged this transfer.',
  'Session expired mid-transfer.',
];

const INITIAL_SETTINGS = {
  savingsAPY: 5.2,
  savingsPayoutFrequency: 'Monthly',
  loanBaseRate: 4.5,
  minLoanAmount: 500,
  maxLoanAmount: 50000,
  minTermMonths: 3,
  maxTermMonths: 36,
  transparentSymmetricAudits: true,
  autoApprovalLoanLimit: 15000,
};

const dedupeById = (list) => {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list.filter((item) => {
    if (!item?.id) return true;
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
};

const CARDS_STORAGE_KEY = 'finora_virtual_cards_v1';
const SIM_META_STORAGE_KEY = 'finora_sim_meta_v1';
const SIM_RECORDS_STORAGE_KEY = 'finora_sim_records_v1';

const loadSimMeta = () => {
  try {
    const raw = localStorage.getItem(SIM_META_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

const saveSimMeta = (metaMap) => {
  try {
    localStorage.setItem(SIM_META_STORAGE_KEY, JSON.stringify(metaMap));
  } catch {
    // Ignore storage quota errors
  }
};

const loadCachedSimRecords = () => {
  try {
    const raw = localStorage.getItem(SIM_RECORDS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

const saveCachedSimRecords = (records) => {
  try {
    localStorage.setItem(SIM_RECORDS_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage quota errors
  }
};

const loadCachedCards = () => {
  try {
    const raw = localStorage.getItem(CARDS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

const saveCachedCards = (cardsList) => {
  try {
    localStorage.setItem(CARDS_STORAGE_KEY, JSON.stringify(cardsList));
  } catch {
    // Ignore storage errors
  }
};

export function BankingProvider({ children }) {
  const { currentUser, users } = useAuth();

  const [accounts, setAccounts] = useState({});
  const [savingsMeta, setSavingsMeta] = useState({});
  const [transactions, setTransactions] = useState(() => loadCachedSimRecords());
  const [loans, setLoans] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [settings, setSettings] = useState(INITIAL_SETTINGS);
  const [moneyRequests, setMoneyRequests] = useState([]);
  const [externalTransfers, setExternalTransfers] = useState([]);
  const [virtualCards, setVirtualCards] = useState(() => loadCachedCards());
  const [lastFundedAt, setLastFundedAt] = useState({});
  const [bankingLoading, setBankingLoading] = useState(true);

  useEffect(() => {
    if (IS_MOCK_ENV) {
      setBankingLoading(false);
      return;
    }

    const safetyTimeout = setTimeout(() => {
      setBankingLoading(false);
    }, 3000);

    const fetchBankingData = async () => {
      try {
        const { data: accData } = await supabase.from('accounts').select('*');
        if (accData) {
          const mappedAccs = {};
          accData.forEach(a => { mappedAccs[a.user_id] = { checking: a.checking, savings: a.savings, loan: a.loan }; });
          setAccounts(mappedAccs);
        }

        const { data: txData } = await supabase.from('transactions').select('*');
        if (txData) {
          const simMeta = loadSimMeta();
          const cachedSim = loadCachedSimRecords();
          const mappedDb = txData.map((t) => {
            const localM = simMeta[t.id] || {};
            const sim = isSimulatedRecord(t);
            return {
              id: t.id,
              timestamp: t.timestamp,
              type: t.type,
              category: t.category,
              senderId: t.sender_id,
              senderName: t.sender_name,
              senderAccount: t.sender_account,
              recipientId: t.recipient_id,
              recipientName: t.recipient_name,
              recipientAccount: t.recipient_account,
              amount: parseFloat(t.amount || 0),
              status: t.status,
              failureReason: t.failure_reason,
              note: t.note,
              isSimulated: sim,
              classification: sim ? 'simulated' : 'genuine',
              simCategory: t.sim_category || localM.simCategory || null,
              batchId: t.batch_id || localM.batchId || null,
              batchLabel: t.batch_label || localM.batchLabel || null,
              targetUserId: t.target_user_id || localM.targetUserId || (sim ? (t.sender_id || t.recipient_id) : null),
              isArchived: Boolean(t.is_archived ?? localM.isArchived ?? false),
              generatedBy: t.generated_by || localM.generatedBy || null,
            };
          });
          const dbIds = new Set(mappedDb.map((d) => d.id));
          const localOnlySims = cachedSim.filter((c) => !dbIds.has(c.id));
          setTransactions(dedupeById([...localOnlySims, ...mappedDb]));
        }

        const { data: loanData } = await supabase.from('loans').select('*');
        if (loanData) {
          setLoans(loanData.map(l => ({
            id: l.id, userId: l.user_id, userName: l.user_name,
            amount: l.amount, termMonths: l.term_months, interestRate: l.interest_rate,
            monthlyPayment: l.monthly_payment, remainingAmount: l.remaining_amount,
            status: l.status,
            appliedDate: l.applied_date || l.created_at || l.applied_at || new Date().toISOString().split('T')[0],
            reason: l.reason,
            repaymentSchedule: typeof l.repayment_schedule === 'string'
              ? JSON.parse(l.repayment_schedule || '[]')
              : (l.repayment_schedule || [])
          })));
        }

        const { data: notifData } = await supabase.from('notifications').select('*');
        if (notifData) {
          setNotifications(dedupeById(notifData.map(n => ({
            id: n.id, userId: n.user_id, type: n.type, title: n.title, message: n.message,
            timestamp: n.timestamp, read: n.read, requestId: n.request_id
          }))));
        }

        const { data: mrData } = await supabase.from('money_requests').select('*');
        if (mrData) {
          setMoneyRequests(mrData.map(r => ({
            id: r.id, requesterId: r.requester_id, requesterName: r.requester_name,
            requesterAccount: r.requester_account, fromUserId: r.from_user_id,
            amount: r.amount, note: r.note, status: r.status, timestamp: r.timestamp
          })));
        }

        const { data: settingsData } = await supabase.from('system_settings').select('*').limit(1).single();
        if (settingsData) {
          setSettings({
            savingsAPY: settingsData.savings_apy,
            savingsPayoutFrequency: settingsData.savings_payout_frequency,
            loanBaseRate: settingsData.loan_base_rate,
            minLoanAmount: settingsData.min_loan_amount,
            maxLoanAmount: settingsData.max_loan_amount,
            minTermMonths: settingsData.min_term_months,
            maxTermMonths: settingsData.max_term_months,
            transparentSymmetricAudits: settingsData.transparent_symmetric_audits,
            autoApprovalLoanLimit: settingsData.auto_approval_loan_limit,
          });
        }

        const { data: smData } = await supabase.from('savings_meta').select('*');
        if (smData) {
          const mappedSm = {};
          smData.forEach(sm => {
            mappedSm[sm.user_id] = { accruedInterest: sm.accrued_interest, lastCreditedAt: sm.last_credited_at };
          });
          setSavingsMeta(mappedSm);
        }

        const { data: extData } = await supabase.from('external_transfers').select('*').order('created_at', { ascending: false });
        if (extData) {
          setExternalTransfers(extData.map(e => ({
            id: e.id, userId: e.user_id, userName: e.user_name,
            transferType: e.transfer_type, amount: e.amount,
            bankName: e.bank_name, accountNumber: e.account_number,
            routingNumber: e.routing_number, accountHolder: e.account_holder,
            walletAddress: e.wallet_address, network: e.network,
            note: e.note, status: e.status, failureReason: e.failure_reason,
            createdAt: e.created_at,
          })));
        }

        // Virtual cards hydration (optional DB table, gracefully falls back to localStorage)
        try {
          const { data: cardData, error: cardErr } = await supabase
            .from('virtual_cards')
            .select('*')
            .order('created_at', { ascending: false });
          if (!cardErr && Array.isArray(cardData)) {
            const dbMapped = cardData
              .filter((c) => c.status !== 'Terminated')
              .map((c) => ({
                id: c.id,
                userId: c.user_id,
                label: c.label,
                brand: c.brand,
                theme: c.theme,
                cardNumber: c.card_number,
                expiry: c.expiry,
                cvv: c.cvv,
                holderName: c.holder_name,
                balance: parseFloat(c.balance || 0),
                spendingLimit: parseFloat(c.spending_limit || 5000),
                spentThisMonth: parseFloat(c.spent_this_month || 0),
                status: c.status,
                onlinePayments: c.online_payments !== false,
                internationalPayments: c.international_payments !== false,
                createdAt: c.created_at,
              }));
            if (dbMapped.length > 0) {
              setVirtualCards((prev) => {
                const dbIds = new Set(dbMapped.map((d) => d.id));
                const localOnly = prev.filter((p) => !dbIds.has(p.id));
                const merged = dedupeById([...dbMapped, ...localOnly]);
                saveCachedCards(merged);
                return merged;
              });
            }
          }
        } catch {
          // Non-fatal: localStorage virtual card cache remains active
        }
      } catch (err) {
        console.error('Failed to fetch banking data', err);
      } finally {
        clearTimeout(safetyTimeout);
        setBankingLoading(false);
      }
    };
    fetchBankingData();
    return () => clearTimeout(safetyTimeout);
  }, []);

  // Auto-initialize account for new users (Supabase insert happens in signup)
  useEffect(() => {
    if (currentUser && !accounts[currentUser.id]) {
      setAccounts((prev) => ({
        ...prev,
        [currentUser.id]: { checking: 0.0, savings: 0.0, loan: 0.0 },
      }));
    }
  }, [currentUser]);

  // ─── Supabase Account Sync Helper ─────────────────────────────────────────
  const syncAccount = async (userId, updatedBalances) => {
    if (IS_MOCK_ENV || !userId) return;
    const { checking = 0, savings = 0, loan = 0 } = updatedBalances || {};
    const { error } = await supabase
      .from('accounts')
      .upsert({
        user_id: userId,
        checking: parseFloat(checking || 0),
        savings: parseFloat(savings || 0),
        loan: parseFloat(loan || 0),
        updated_at: new Date().toISOString()
      }, { onConflict: 'user_id' });
    if (error) {
      // Non-fatal: log the error but do NOT throw — allow the financial transaction to complete
      console.warn('[syncAccount] Account sync warning (non-fatal):', userId, error.message || error);
    }
  };

  // Insert notifications into Supabase
  const insertNotifications = async (notifArray) => {
    if (IS_MOCK_ENV || !notifArray?.length) return;
    const rows = notifArray.map(n => {
      const row = {
        id: n.id,
        user_id: n.userId,
        type: n.type,
        title: n.title,
        message: n.message,
        timestamp: n.timestamp,
        read: n.read || false,
      };
      if (n.requestId) {
        row.request_id = n.requestId;
      }
      return row;
    });

    let { error } = await supabase.from('notifications').insert(rows);
    if (error && error.message?.includes('request_id')) {
      const fallbackRows = rows.map(({ request_id, ...rest }) => rest);
      const res = await supabase.from('notifications').insert(fallbackRows);
      error = res.error;
    }

    if (error) {
      console.warn('[insertNotifications] Non-fatal notification insert warning:', error);
      // Non-fatal: do not block or rollback financial transaction if notification fails
    }
  };

  const getUserBalances = (userId = currentUser?.id) => {
    if (!userId) return { checking: 0, savings: 0, loan: 0, netWorth: 0 };
    const acc = accounts[userId] || { checking: 0, savings: 0, loan: 0 };
    return { ...acc, netWorth: acc.checking + acc.savings - acc.loan };
  };

  const getVisibleTransactions = () => {
    if (!currentUser) return [];
    if (currentUser.role === 'admin') return transactions;
    return transactions
      .filter((tx) => {
        if (tx.isArchived) return false;
        if (isSimulatedRecord(tx)) {
          return tx.targetUserId
            ? tx.targetUserId === currentUser.id
            : (tx.senderId === currentUser.id || tx.recipientId === currentUser.id);
        }
        return tx.senderId === currentUser.id || tx.recipientId === currentUser.id;
      })
      .map(sanitizeTxForUser);
  };

  const lookupUserByIdentifier = (query) => {
    if (!query || !query.trim()) return null;
    const q = query.trim().toLowerCase();
    const cleanQ = q.replace(/^@/, ''); // Strip leading @ if user typed @username

    return (
      users.find((u) => {
        if (!u) return false;
        const email = (u.email || '').toLowerCase();
        const accNo = (u.accountNo || u.account_no || '').toLowerCase();
        const id = (u.id || '').toLowerCase();
        const name = (u.name || '').toLowerCase();
        const username = (u.username || '').toLowerCase();
        const dotName = name.replace(/\s+/g, '.');
        const noSpaceName = name.replace(/\s+/g, '');

        return (
          email === q ||
          accNo === q ||
          id === q ||
          username === cleanQ ||
          name === q ||
          dotName === cleanQ ||
          noSpaceName === cleanQ ||
          name.includes(q) ||
          username.includes(cleanQ) ||
          email.includes(q) ||
          accNo.includes(q)
        );
      }) || null
    );
  };

  // ─── Transfers ────────────────────────────────────────────────────────────

  const transferFunds = async ({ recipientId, recipientAccountNo, amount, note, sourceAccountType = 'checking' }) => {
    if (!currentUser) throw new Error('You must be logged in to transfer.');
    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) throw new Error('Enter a valid amount greater than $0.00.');

    const senderId = currentUser.id;
    const senderBalances = accounts[senderId] || { checking: 0, savings: 0, loan: 0 };
    if (senderBalances[sourceAccountType] < parsedAmount)
      throw new Error(`Insufficient funds in your ${sourceAccountType} account.`);

    let recipientUser = null;
    if (recipientId) {
      recipientUser = users.find((u) => u.id === recipientId);
    } else if (recipientAccountNo) {
      recipientUser = users.find((u) => u.accountNo === recipientAccountNo);
    }
    if (!recipientUser) throw new Error('Recipient not found. Check the account details and try again.');
    if (recipientUser.id === senderId) throw new Error('Cannot transfer money to yourself.');

    const senderAcc = accounts[senderId] || { checking: 0, savings: 0, loan: 0 };
    const recipientAcc = accounts[recipientUser.id] || { checking: 0, savings: 0, loan: 0 };

    const newSenderAcc = { ...senderAcc, [sourceAccountType]: senderAcc[sourceAccountType] - parsedAmount };
    const newRecipientAcc = { ...recipientAcc, checking: recipientAcc.checking + parsedAmount };

    const prevAccounts = { ...accounts };
    const prevTransactions = [...transactions];
    const prevNotifications = [...notifications];

    setAccounts((prev) => ({
      ...prev,
      [senderId]: newSenderAcc,
      [recipientUser.id]: newRecipientAcc,
    }));

    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const txId = `tx_${Date.now()}`;
    const sNotifId = `notif_${Date.now()}_s`;
    const rNotifId = `notif_${Date.now() + 1}_r`;
    const sMsg = `You sent $${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} to ${recipientUser.name}.`;
    const rMsg = `You received $${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} from ${currentUser.name}.`;
    const newTx = {
      id: txId, timestamp, type: 'transfer', category: 'Transfer',
      senderId, senderName: currentUser.name, senderAccount: currentUser.accountNo,
      recipientId: recipientUser.id, recipientName: recipientUser.name, recipientAccount: recipientUser.accountNo,
      amount: parsedAmount, status: 'Completed', note: note || 'Peer-to-peer transfer',
    };

    setTransactions((prev) => [newTx, ...prev]);
    setNotifications((prev) => [
      { id: sNotifId, userId: senderId, type: 'transfer_sent', title: 'Transfer Sent', message: sMsg, timestamp, read: false },
      { id: rNotifId, userId: recipientUser.id, type: 'transfer_received', title: 'Money Received', message: rMsg, timestamp, read: false },
      ...prev,
    ]);
    dispatchSuccess({ title: 'Transfer Completed', message: sMsg });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          const { error: txErr } = await supabase.from('transactions').insert({
            id: newTx.id, timestamp: newTx.timestamp, type: newTx.type, category: newTx.category,
            sender_id: newTx.senderId, sender_name: newTx.senderName, sender_account: newTx.senderAccount,
            recipient_id: newTx.recipientId, recipient_name: newTx.recipientName, recipient_account: newTx.recipientAccount,
            amount: newTx.amount, status: newTx.status, note: newTx.note,
          });
          if (txErr) console.warn('[transferFunds] tx insert warning (non-fatal):', txErr.message || txErr);

          await Promise.all([
            syncAccount(senderId, newSenderAcc),
            syncAccount(recipientUser.id, newRecipientAcc),
            insertNotifications([
              { id: sNotifId, userId: senderId, type: 'transfer_sent', title: 'Transfer Sent', message: sMsg, timestamp, read: false },
              { id: rNotifId, userId: recipientUser.id, type: 'transfer_received', title: 'Money Received', message: rMsg, timestamp, read: false },
            ]),
          ]);
        } catch (err) {
          // Non-fatal: UI already reflects the completed transfer — just log
          console.warn('[transferFunds] Background DB sync warning (non-fatal):', err.message || err);
        }
      })();
    }

    return newTx;
  };

  // ─── Direct Account Deposit / Credit ──────────────────────────────────────

  const mintCurrency = async ({
    targetUserId,
    amount,
    note,
    fundingSource = 'wire_transfer',
    customSenderName = '',
  }) => {
    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) throw new Error('Enter a valid amount.');
    const targetUser = users.find((u) => u.id === targetUserId);
    if (!targetUser) throw new Error('Target user not found.');

    const source = getFundingSource(fundingSource);
    const resolvedSenderName = (customSenderName || '').trim() || source.senderName;
    const resolvedNote = (note || '').trim() || source.defaultNote;

    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const txId = `dep_${Date.now()}`;

    const oldTargetAcc = accounts[targetUserId] || { checking: 0, savings: 0, loan: 0 };
    const newTargetAcc = { ...oldTargetAcc, checking: oldTargetAcc.checking + parsedAmount };

    setAccounts((prev) => ({ ...prev, [targetUserId]: newTargetAcc }));
    setLastFundedAt((prev) => ({ ...prev, [targetUserId]: new Date().toISOString() }));

    const mintNotifId = `notif_dep_${Date.now()}`;
    const mintNotif = {
      id: mintNotifId, userId: targetUserId, type: 'admin_funded',
      title: `${source.category} Received`,
      message: `$${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} from ${resolvedSenderName} has been credited to your checking account.`,
      timestamp, read: false,
    };
    const mintTx = {
      id: txId, timestamp, type: 'deposit', category: source.category,
      senderId: null, senderName: resolvedSenderName,
      senderAccount: source.senderAccount,
      recipientId: targetUserId, recipientName: targetUser.name, recipientAccount: targetUser.accountNo,
      amount: parsedAmount, status: 'Completed', note: resolvedNote,
    };
    setTransactions((prev) => [mintTx, ...prev]);
    setNotifications((prev) => [mintNotif, ...prev]);
    dispatchSuccess({
      title: 'Account Funded',
      message: `$${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} credited to ${targetUser.name} via ${source.label}.`,
    });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          const { error: txError } = await supabase.from('transactions').insert({
            id: mintTx.id, timestamp: mintTx.timestamp, type: mintTx.type, category: mintTx.category,
            sender_id: null, sender_name: mintTx.senderName, sender_account: mintTx.senderAccount,
            recipient_id: mintTx.recipientId, recipient_name: mintTx.recipientName, recipient_account: mintTx.recipientAccount,
            amount: mintTx.amount, status: mintTx.status, note: mintTx.note,
          });
          if (txError) {
            console.warn('[mintCurrency] Transaction insert warning (non-fatal):', txError.message || txError);
          }
          await Promise.all([
            syncAccount(targetUserId, newTargetAcc),
            insertNotifications([mintNotif]),
          ]);
        } catch (err) {
          console.warn('[mintCurrency] Background sync warning (non-fatal):', err.message || err);
        }
      })();
    }

    return mintTx;
  };

  // ─── Admin: Toggle Transaction Status ─────────────────────────────────────

  const toggleTransactionStatus = async (txId) => {
    const prevTransactions = [...transactions];
    const prevAccounts = { ...accounts };
    const prevNotifications = [...notifications];

    setTransactions((prev) =>
      prev.map((tx) => {
        if (tx.id !== txId) return tx;
        if (tx.status === 'Completed') {
          return {
            ...tx,
            status: 'Failed',
            failureReason: FAILURE_REASONS[Math.floor(Math.random() * FAILURE_REASONS.length)],
          };
        }
        if (tx.status === 'Failed') {
          if (!isSimulatedRecord(tx)) {
            const sAcc = accounts[tx.senderId];
            const rAcc = accounts[tx.recipientId];
            if (sAcc && rAcc) {
              setAccounts((prev2) => ({
                ...prev2,
                [tx.senderId]: { ...sAcc, checking: sAcc.checking + tx.amount },
                [tx.recipientId]: { ...rAcc, checking: Math.max(0, rAcc.checking - tx.amount) },
              }));
            }
          }
          const { failureReason: _fr, ...rest } = tx;
          return { ...rest, status: 'Completed' };
        }
        return { ...tx, status: 'Completed' };
      })
    );

    const tx = transactions.find((t) => t.id === txId);
    let newStatus = 'Completed';
    if (tx && tx.status === 'Completed') {
      newStatus = 'Failed';
      const reason = FAILURE_REASONS[Math.floor(Math.random() * FAILURE_REASONS.length)];
      const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 16);
      if (!isSimulatedRecord(tx)) {
        setNotifications((prev) => [
          {
            id: `notif_fail_s_${Date.now()}`,
            userId: tx.senderId,
            type: 'transfer_failed',
            title: 'Transfer Failed',
            message: `Your transfer of $${tx.amount.toLocaleString('en-US', { minimumFractionDigits: 2 })} to ${tx.recipientName} has failed. Reason: ${reason}`,
            timestamp, read: false,
          },
          {
            id: `notif_fail_r_${Date.now()}`,
            userId: tx.recipientId,
            type: 'transfer_failed',
            title: 'Incoming Transfer Failed',
            message: `A transfer of $${tx.amount.toLocaleString('en-US', { minimumFractionDigits: 2 })} from ${tx.senderName} has failed. Reason: ${reason}`,
            timestamp, read: false,
          },
          ...prev,
        ]);
      }
    } else if (tx && tx.status === 'Failed') {
      newStatus = 'Completed';
    }

    if (!IS_MOCK_ENV && tx) {
      (async () => {
        try {
          const { error } = await supabase.from('transactions').update({ status: newStatus }).eq('id', txId);
          if (error) console.warn('[toggleTransactionStatus] DB update warning (non-fatal):', error.message || error);
        } catch (err) {
          console.warn('[toggleTransactionStatus] Warning (non-fatal):', err.message || err);
        }
      })();
    }
  };

  // ─── Savings ──────────────────────────────────────────────────────────────

  const manageSavingsDeposit = async ({ action, amount }) => {
    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) throw new Error('Enter a valid positive amount.');
    const userId = currentUser.id;
    const cur = accounts[userId] || { checking: 0, savings: 0, loan: 0 };

    const prevAccounts = { ...accounts };
    const prevTransactions = [...transactions];

    if (action === 'deposit') {
      if (cur.checking < parsedAmount) throw new Error('Insufficient funds in Checking.');
      setAccounts((prev) => ({
        ...prev,
        [userId]: { ...prev[userId], checking: prev[userId].checking - parsedAmount, savings: prev[userId].savings + parsedAmount },
      }));
    } else {
      if (cur.savings < parsedAmount) throw new Error('Insufficient funds in Savings.');
      setAccounts((prev) => ({
        ...prev,
        [userId]: { ...prev[userId], savings: prev[userId].savings - parsedAmount, checking: prev[userId].checking + parsedAmount },
      }));
    }

    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const newTx = {
      id: `savings_${Date.now()}`, timestamp,
      type: action === 'deposit' ? 'deposit' : 'withdraw',
      category: action === 'deposit' ? 'Savings Deposit' : 'Savings Withdrawal',
      senderId: userId, senderName: currentUser.name, senderAccount: currentUser.accountNo,
      recipientId: userId, recipientName: currentUser.name, recipientAccount: currentUser.accountNo,
      amount: parsedAmount, status: 'Completed', note: `Savings ${action}`,
    };
    const savingsNotifId = `notif_savings_${Date.now()}`;
    const savingsNotif = {
      id: savingsNotifId, userId,
      type: action === 'deposit' ? 'savings_deposit' : 'savings_withdrawal',
      title: action === 'deposit' ? '🐷 Savings Deposit Successful' : '🏦 Savings Withdrawal Complete',
      message: `$${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} ${action === 'deposit' ? 'transferred to your High-Yield Savings' : 'withdrawn to your checking account'}.`,
      timestamp, read: false,
    };

    setTransactions((prev) => [newTx, ...prev]);
    setNotifications((prev) => [savingsNotif, ...prev]);
    dispatchSuccess({
      title: action === 'deposit' ? 'Savings Deposited' : 'Savings Withdrawn',
      message: savingsNotif.message,
    });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          const { error } = await supabase.from('transactions').insert({
            id: newTx.id, timestamp: newTx.timestamp, type: newTx.type, category: newTx.category,
            sender_id: newTx.senderId, sender_name: newTx.senderName, sender_account: newTx.senderAccount,
            recipient_id: newTx.recipientId, recipient_name: newTx.recipientName, recipient_account: newTx.recipientAccount,
            amount: newTx.amount, status: newTx.status, note: newTx.note
          });
          if (error) console.warn('[manageSavingsDeposit] tx insert warning (non-fatal):', error.message || error);
          const userAcc = accounts[userId];
          const newChecking = action === 'deposit' ? (userAcc?.checking ?? 0) - parsedAmount : (userAcc?.checking ?? 0) + parsedAmount;
          const newSavings = action === 'deposit' ? (userAcc?.savings ?? 0) + parsedAmount : (userAcc?.savings ?? 0) - parsedAmount;
          await Promise.all([
            syncAccount(userId, { checking: newChecking, savings: newSavings, loan: userAcc?.loan ?? 0 }),
            insertNotifications([savingsNotif]),
          ]);
        } catch (err) {
          console.warn('[manageSavingsDeposit] Background sync warning (non-fatal):', err.message || err);
        }
      })();
    }
  };

  const simulateInterestAccrual = async () => {
    const rate = (settings.savingsAPY || 5.2) / 100 / 12;
    const timestamp = new Date().toISOString().split('T')[0];

    const prevAccounts = { ...accounts };
    const prevSavingsMeta = { ...savingsMeta };
    const prevNotifications = [...notifications];

    setAccounts((prev) => {
      const next = { ...prev };
      Object.keys(next).forEach((uid) => {
        if (next[uid].savings > 0) {
          const interest = Math.round(next[uid].savings * rate * 100) / 100;
          next[uid] = { ...next[uid], savings: next[uid].savings + interest };
          setSavingsMeta((sm) => ({
            ...sm,
            [uid]: { accruedInterest: ((sm[uid]?.accruedInterest || 0) + interest), lastCreditedAt: timestamp },
          }));
          setNotifications((n) => [{
            id: `notif_int_${uid}_${Date.now()}`,
            userId: uid, type: 'interest_credited',
            title: 'Interest Credited',
            message: `$${interest.toFixed(2)} interest credited to your Savings (${settings.savingsAPY}% APY).`,
            timestamp: new Date().toISOString().replace('T', ' ').substring(0, 16), read: false,
          }, ...n]);
        }
      });
      return next;
    });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          const upsertPromises = Object.entries(accounts).map(([uid, acc]) =>
            supabase.from('accounts').upsert({ user_id: uid, checking: acc.checking, savings: acc.savings, loan: acc.loan, updated_at: new Date().toISOString() })
          );
          const smPromises = Object.entries(savingsMeta).map(([uid, sm]) =>
            supabase.from('savings_meta').upsert({ user_id: uid, accrued_interest: sm.accruedInterest, last_credited_at: sm.lastCreditedAt })
          );
          await Promise.all([...upsertPromises, ...smPromises]);
        } catch (err) {
          console.warn('[simulateInterestAccrual] Background sync warning (non-fatal):', err.message || err);
        }
      })();
    }
  };

  // ─── Loans ────────────────────────────────────────────────────────────────

  const applyForLoan = async ({ amount, termMonths, reason }) => {
    if (!currentUser) throw new Error('Must be logged in.');
    const parsedAmount = parseFloat(amount);
    const minAmt = settings.minLoanAmount || 500;
    const maxAmt = settings.maxLoanAmount || 50000;
    if (isNaN(parsedAmount) || parsedAmount < minAmt) throw new Error(`Minimum loan amount is $${minAmt.toLocaleString()}.`);
    if (parsedAmount > maxAmt) throw new Error(`Maximum loan amount is $${maxAmt.toLocaleString()}.`);

    const rate = settings.loanBaseRate || 4.5;
    const monthlyInterest = rate / 100 / 12;
    const n = parseInt(termMonths) || 12;
    const monthlyPayment =
      (parsedAmount * monthlyInterest * Math.pow(1 + monthlyInterest, n)) /
      (Math.pow(1 + monthlyInterest, n) - 1);

    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const startDate = new Date();

    const schedule = Array.from({ length: Math.min(n, 24) }).map((_, idx) => {
      const due = new Date(startDate);
      due.setMonth(due.getMonth() + idx + 1);
      return {
        id: idx + 1,
        dueDate: due.toISOString().split('T')[0],
        amount: Math.round(monthlyPayment * 100) / 100,
        status: 'Pending',
      };
    });

    const prevLoans = [...loans];
    const prevNotifications = [...notifications];

    const newLoan = {
      id: `loan_${Date.now()}`, userId: currentUser.id, userName: currentUser.name,
      amount: parsedAmount, termMonths: n, interestRate: rate,
      monthlyPayment: Math.round(monthlyPayment * 100) / 100,
      remainingAmount: parsedAmount, status: 'Pending',
      appliedDate: timestamp.split(' ')[0], reason: reason || 'Personal loan',
      repaymentSchedule: schedule,
    };

    const submitNotif = {
      id: `notif_loan_sub_${Date.now()}`, userId: currentUser.id, type: 'money_request',
      title: '📩 Loan Application Under Review',
      message: `Your loan application for $${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} has been submitted for underwriting review.`,
      timestamp, read: false,
    };

    setLoans((prev) => [newLoan, ...prev]);
    setNotifications((prev) => [submitNotif, ...prev]);

    dispatchSuccess({
      title: 'Application Submitted',
      message: `Loan application for $${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} submitted for credit review.`,
    });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          const { error } = await supabase.from('loans').insert({
            id: newLoan.id,
            user_id: newLoan.userId,
            user_name: newLoan.userName,
            amount: newLoan.amount,
            term_months: newLoan.termMonths,
            interest_rate: newLoan.interestRate,
            monthly_payment: newLoan.monthlyPayment,
            remaining_amount: newLoan.remainingAmount,
            status: newLoan.status,
            applied_date: newLoan.appliedDate,
            reason: newLoan.reason,
            repayment_schedule: typeof newLoan.repaymentSchedule === 'object'
              ? JSON.stringify(newLoan.repaymentSchedule)
              : newLoan.repaymentSchedule,
          });
          if (error) console.warn('[applyForLoan] insert warning (non-fatal):', error.message || error);
          await insertNotifications([submitNotif]);
        } catch (err) {
          console.warn('[applyForLoan] Background sync warning (non-fatal):', err.message || err);
        }
      })();
    }

    return newLoan;
  };

  const approveLoan = async (loanId) => {
    const loan = loans.find((l) => l.id === loanId);
    if (!loan) throw new Error('Loan not found.');
    if (loan.status === 'Active') throw new Error('Loan is already active.');
    const targetUserId = loan.userId;
    const parsedAmount = loan.amount;

    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const prevLoans = [...loans];
    const prevAccounts = { ...accounts };
    const prevTransactions = [...transactions];
    const prevNotifications = [...notifications];

    setLoans((prev) => prev.map((l) => l.id === loanId ? { ...l, status: 'Active' } : l));

    setAccounts((prev) => {
      const uAcc = prev[targetUserId] || { checking: 0, savings: 0, loan: 0 };
      return { ...prev, [targetUserId]: { ...uAcc, checking: uAcc.checking + parsedAmount, loan: uAcc.loan + parsedAmount } };
    });

    const disburseTx = {
      id: `disburse_${Date.now()}`, timestamp, type: 'loan_disbursement', category: 'Loan Disbursement',
      senderId: 'usr_admin', senderName: 'Finora Credit Treasury', senderAccount: 'FIN-TREASURY-01',
      recipientId: targetUserId, recipientName: loan.userName, recipientAccount: targetUserId,
      amount: parsedAmount, status: 'Completed', note: `Loan Disbursement (#${loan.id})`,
    };
    setTransactions((prev) => [disburseTx, ...prev]);

    const approveNotif = {
      id: `notif_loan_app_${Date.now()}`, userId: targetUserId, type: 'admin_funded',
      title: 'Loan Approved & Disbursed',
      message: `Your loan of $${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} has been approved and credited to your checking account.`,
      timestamp, read: false,
    };
    setNotifications((prev) => [approveNotif, ...prev]);

    dispatchSuccess({
      title: 'Loan Approved',
      message: `$${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} disbursed to ${loan.userName}.`,
    });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          const { error: loanErr } = await supabase.from('loans').update({ status: 'Active' }).eq('id', loanId);
          if (loanErr) console.warn('[approveLoan] loan update warning (non-fatal):', loanErr.message || loanErr);

          const userAcc = accounts[targetUserId];
          await syncAccount(targetUserId, {
            checking: (userAcc?.checking ?? 0) + parsedAmount,
            savings: userAcc?.savings ?? 0,
            loan: (userAcc?.loan ?? 0) + parsedAmount,
          });

          await supabase.from('transactions').insert({
            id: disburseTx.id, timestamp: disburseTx.timestamp, type: disburseTx.type, category: disburseTx.category,
            sender_id: null, sender_name: disburseTx.senderName, sender_account: disburseTx.senderAccount,
            recipient_id: disburseTx.recipientId, recipient_name: disburseTx.recipientName, recipient_account: disburseTx.recipientAccount,
            amount: disburseTx.amount, status: disburseTx.status, note: disburseTx.note
          });

          await insertNotifications([approveNotif]);
        } catch (err) {
          console.warn('[approveLoan] Background sync warning (non-fatal):', err.message || err);
        }
      })();
    }
  };

  const rejectLoan = async (loanId, reason) => {
    const loan = loans.find((l) => l.id === loanId);
    if (!loan) throw new Error('Loan not found.');
    const targetUserId = loan.userId;

    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const prevLoans = [...loans];
    const prevNotifications = [...notifications];

    setLoans((prev) => prev.map((l) => l.id === loanId ? { ...l, status: 'Rejected' } : l));

    const rejectNotif = {
      id: `notif_loan_rej_${Date.now()}`, userId: targetUserId, type: 'transfer_failed',
      title: 'Loan Application Declined',
      message: `Your loan application for $${loan.amount.toLocaleString('en-US', { minimumFractionDigits: 2 })} was not approved after credit review. ${reason ? `Reason: ${reason}` : ''}`,
      timestamp, read: false,
    };
    setNotifications((prev) => [rejectNotif, ...prev]);

    dispatchSuccess({
      title: 'Loan Rejected',
      message: `Loan application for ${loan.userName} has been rejected.`,
    });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          const { error } = await supabase.from('loans').update({ status: 'Rejected' }).eq('id', loanId);
          if (error) console.warn('[rejectLoan] update warning (non-fatal):', error.message || error);
          await insertNotifications([rejectNotif]);
        } catch (err) {
          console.warn('[rejectLoan] Background sync warning (non-fatal):', err.message || err);
        }
      })();
    }
  };

  const repayLoanInstallment = async (loanId, amount) => {
    const parsedAmount = parseFloat(amount);
    const userId = currentUser.id;
    const curChecking = accounts[userId]?.checking || 0;
    if (curChecking < parsedAmount) throw new Error('Insufficient funds in Checking for repayment.');

    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 16);

    const prevAccounts = { ...accounts };
    const prevLoans = [...loans];
    const prevTransactions = [...transactions];

    setAccounts((prev) => ({
      ...prev,
      [userId]: { ...prev[userId], checking: prev[userId].checking - parsedAmount, loan: Math.max(0, prev[userId].loan - parsedAmount) },
    }));

    setLoans((prev) => prev.map((l) => {
      if (l.id !== loanId) return l;
      const nextRem = Math.max(0, l.remainingAmount - parsedAmount);
      const isFullPayoff = nextRem === 0;

      let remainingPaymentToApply = parsedAmount;
      const updatedSchedule = l.repaymentSchedule.map((s) => {
        if (isFullPayoff) return { ...s, status: 'Paid' };
        if (s.status === 'Pending' && remainingPaymentToApply >= s.amount * 0.9) {
          remainingPaymentToApply -= s.amount;
          return { ...s, status: 'Paid' };
        }
        return s;
      });

      return {
        ...l,
        remainingAmount: nextRem,
        status: isFullPayoff ? 'Repaid' : l.status,
        repaymentSchedule: updatedSchedule,
      };
    }));

    const newTx = {
      id: `repay_${Date.now()}`, timestamp, type: 'loan_repayment', category: 'Loan Repayment',
      senderId: userId, senderName: currentUser.name, senderAccount: currentUser.accountNo,
      recipientId: 'usr_admin', recipientName: 'Finora Credit Treasury', recipientAccount: 'FIN-TREASURY-01',
      amount: parsedAmount, status: 'Completed', note: `Loan Repayment (#${loanId})`,
    };

    const repayNotifId = `notif_repay_${Date.now()}`;
    const repayNotif = {
      id: repayNotifId, userId, type: 'loan_repayment',
      title: 'Loan Payment Processed',
      message: `$${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} paid towards loan #${loanId}.`,
      timestamp, read: false,
    };

    const prevNotifications = [...notifications];
    setTransactions((prev) => [newTx, ...prev]);
    setNotifications((prev) => [repayNotif, ...prev]);

    dispatchSuccess({
      title: 'Repayment Successful',
      message: `$${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} paid towards your loan.`,
    });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          const { error } = await supabase.from('transactions').insert({
            id: newTx.id, timestamp: newTx.timestamp, type: newTx.type, category: newTx.category,
            sender_id: newTx.senderId, sender_name: newTx.senderName, sender_account: newTx.senderAccount,
            recipient_id: null, recipient_name: newTx.recipientName, recipient_account: newTx.recipientAccount,
            amount: newTx.amount, status: newTx.status, note: newTx.note
          });
          if (error) console.warn('[repayLoanInstallment] tx insert warning (non-fatal):', error.message || error);
          const userAcc = accounts[userId];
          const newChecking = (userAcc?.checking ?? 0) - parsedAmount;
          const newLoanBal = Math.max(0, (userAcc?.loan ?? 0) - parsedAmount);
          await syncAccount(userId, { checking: newChecking, savings: userAcc?.savings ?? 0, loan: newLoanBal });
          const updatedLoan = loans.find(l => l.id === loanId);
          if (updatedLoan) {
            await supabase.from('loans').update({
              remaining_amount: updatedLoan.remainingAmount,
              status: updatedLoan.status,
              repayment_schedule: updatedLoan.repaymentSchedule,
            }).eq('id', loanId);
          }
        } catch (err) {
          console.warn('[repayLoanInstallment] Background sync warning (non-fatal):', err.message || err);
        }
      })();
    }
  };

  // ─── Request Money ─────────────────────────────────────────────────────────

  const createMoneyRequest = async ({ fromUserId, amount, note }) => {
    if (!currentUser) throw new Error('Must be logged in.');
    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) throw new Error('Enter a valid amount.');
    const requestId = `req_${Date.now()}`;
    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 16);

    const prevMoneyRequests = [...moneyRequests];
    const prevNotifications = [...notifications];

    const newReq = {
      id: requestId,
      requesterId: currentUser.id,
      requesterName: currentUser.name,
      requesterAccount: currentUser.accountNo,
      fromUserId: fromUserId || null,
      amount: parsedAmount,
      note: note || 'Payment request',
      status: 'Pending',
      timestamp,
    };
    setMoneyRequests((prev) => [newReq, ...prev]);

    if (fromUserId) {
      setNotifications((prev) => [{
        id: `notif_req_${Date.now()}`,
        userId: fromUserId,
        type: 'money_request',
        title: 'Money Request',
        message: `${currentUser.name} is requesting $${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}. ${note || ''}`,
        timestamp, read: false,
        requestId,
      }, ...prev]);
    }

    dispatchSuccess({
      title: 'Request Sent',
      message: `Payment request for $${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} has been created and sent.`,
    });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          const { error } = await supabase.from('money_requests').insert({
            id: newReq.id, requester_id: newReq.requesterId, requester_name: newReq.requesterName,
            requester_account: newReq.requesterAccount, from_user_id: newReq.fromUserId,
            amount: newReq.amount, note: newReq.note, status: newReq.status, timestamp: newReq.timestamp
          });
          if (error) console.warn('[createMoneyRequest] insert warning (non-fatal):', error.message || error);
        } catch (err) {
          console.warn('[createMoneyRequest] Warning (non-fatal):', err.message || err);
        }
      })();
    }

    return newReq;
  };

  // ─── Notifications ─────────────────────────────────────────────────────────

  const markNotificationRead = async (notifId) => {
    const prevNotifications = [...notifications];
    setNotifications((prev) => prev.map((n) => (n.id === notifId ? { ...n, read: true } : n)));
    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          const { error } = await supabase.from('notifications').update({ read: true }).eq('id', notifId);
          if (error) console.warn('[markNotificationRead] warning (non-fatal):', error.message || error);
        } catch (err) {
          console.warn('[markNotificationRead] warning (non-fatal):', err.message || err);
        }
      })();
    }
  };

  const markAllNotificationsRead = async (userId) => {
    const prevNotifications = [...notifications];
    setNotifications((prev) => prev.map((n) => (n.userId === userId ? { ...n, read: true } : n)));
    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          const { error } = await supabase.from('notifications').update({ read: true }).eq('user_id', userId);
          if (error) console.warn('[markAllNotificationsRead] warning (non-fatal):', error.message || error);
        } catch (err) {
          console.warn('[markAllNotificationsRead] warning (non-fatal):', err.message || err);
        }
      })();
    }
  };

  // ─── Settings ──────────────────────────────────────────────────────────────

  const updateSettings = async (newSettings) => {
    const prevSettings = { ...settings };
    setSettings((prev) => ({ ...prev, ...newSettings }));
    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          const { error } = await supabase.from('system_settings').update(newSettings).eq('id', 1);
          if (error) console.warn('[updateSettings] warning (non-fatal):', error.message || error);
        } catch (err) {
          console.warn('[updateSettings] warning (non-fatal):', err.message || err);
        }
      })();
    }
  };

  // ─── External Transfers (Bank / Crypto) ───────────────────────────────────

  const submitExternalTransfer = async ({ transferType, amount, bankName, accountNumber, routingNumber, accountHolder, walletAddress, network, note }) => {
    if (!currentUser) throw new Error('Must be logged in.');
    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) throw new Error('Enter a valid amount.');

    const senderId = currentUser.id;
    const uAcc = accounts[senderId] || { checking: 0, savings: 0, loan: 0 };
    if (uAcc.checking < parsedAmount) throw new Error('Insufficient funds in your checking account.');

    const timestamp = new Date().toISOString();
    const id = `ext_${Date.now()}`;

    const newExt = {
      id, userId: senderId, userName: currentUser.name,
      transferType, amount: parsedAmount,
      bankName: bankName || null, accountNumber: accountNumber || null,
      routingNumber: routingNumber || null, accountHolder: accountHolder || null,
      walletAddress: walletAddress || null, network: network || null,
      note: note || null, status: 'Pending', failureReason: null, createdAt: timestamp,
    };

    const submitNotif = {
      id: `notif_ext_${Date.now()}`,
      userId: senderId,
      type: 'money_request',
      title: transferType === 'crypto' ? '₿ Crypto Transfer Submitted' : '🏦 Bank Transfer Submitted',
      message: `Your $${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} ${transferType === 'crypto' ? 'USDT' : 'bank'} transfer is in clearing review and pending settlement.`,
      timestamp: timestamp.replace('T', ' ').substring(0, 16),
      read: false,
    };

    const newSenderAcc = { ...uAcc, checking: uAcc.checking - parsedAmount };
    const prevAccounts = { ...accounts };
    const prevExternalTransfers = [...externalTransfers];
    const prevNotifications = [...notifications];

    setAccounts((prev) => ({ ...prev, [senderId]: newSenderAcc }));
    setExternalTransfers((prev) => [newExt, ...prev]);
    setNotifications((prev) => [submitNotif, ...prev]);

    dispatchSuccess({
      title: 'Transfer Submitted',
      message: submitNotif.message,
    });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          const { error } = await supabase.from('external_transfers').insert({
            id: newExt.id, user_id: newExt.userId, user_name: newExt.userName,
            transfer_type: newExt.transferType, amount: newExt.amount,
            bank_name: newExt.bankName, account_number: newExt.accountNumber,
            routing_number: newExt.routingNumber, account_holder: newExt.accountHolder,
            wallet_address: newExt.walletAddress, network: newExt.network,
            note: newExt.note, status: 'Pending',
          });
          if (error) {
            // Non-fatal: UI already updated, don't rollback the user experience
            console.warn('[submitExternalTransfer] DB insert warning (non-fatal):', error.message || error);
          }
          await Promise.all([
            syncAccount(senderId, newSenderAcc),
            insertNotifications([submitNotif]),
          ]);
        } catch (err) {
          console.warn('[submitExternalTransfer] Background sync warning (non-fatal):', err.message || err);
        }
      })();
    }

    return newExt;
  };

  const resolveExternalTransfer = async (extId, { status, failureReason }) => {
    const ext = externalTransfers.find((e) => e.id === extId);
    if (!ext) throw new Error('Transfer not found.');

    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const prevAccounts = { ...accounts };
    const prevExternalTransfers = [...externalTransfers];
    const prevNotifications = [...notifications];

    setExternalTransfers((prev) =>
      prev.map((e) => e.id === extId ? { ...e, status, failureReason: failureReason || null } : e)
    );

    // If failed/rejected by admin, refund money to user's checking account
    let updatedAcc = null;
    if (status === 'Failed' || status === 'Rejected') {
      const uAcc = accounts[ext.userId] || { checking: 0, savings: 0, loan: 0 };
      updatedAcc = { ...uAcc, checking: uAcc.checking + ext.amount };
      setAccounts((prev) => ({ ...prev, [ext.userId]: updatedAcc }));
    }

    const resolveNotif = {
      id: `notif_ext_res_${Date.now()}`,
      userId: ext.userId,
      type: status === 'Completed' ? 'transfer_sent' : 'transfer_failed',
      title: status === 'Completed'
        ? `${ext.transferType === 'crypto' ? 'Crypto' : 'Bank'} Transfer Approved`
        : `${ext.transferType === 'crypto' ? 'Crypto' : 'Bank'} Transfer Failed`,
      message: status === 'Completed'
        ? `Your $${ext.amount.toLocaleString('en-US', { minimumFractionDigits: 2 })} ${ext.transferType === 'crypto' ? 'USDT' : 'bank'} transfer has been approved and processed successfully.`
        : `Your $${ext.amount.toLocaleString('en-US', { minimumFractionDigits: 2 })} ${ext.transferType === 'crypto' ? 'USDT' : 'bank'} transfer was declined.${failureReason ? ` Reason: ${failureReason}` : ''}`,
      timestamp,
      read: false,
    };
    setNotifications((prev) => [resolveNotif, ...prev]);

    dispatchSuccess({
      title: status === 'Completed' ? 'Transfer Approved' : 'Transfer Rejected',
      message: `External transfer for ${ext.userName} marked as ${status}.`,
    });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          // DB status CHECK constraint only allows: Pending, Completed, Failed
          // Map 'Rejected' → 'Failed' so the constraint is never violated
          const dbStatus = status === 'Rejected' ? 'Failed' : status;
          const { error } = await supabase
            .from('external_transfers')
            .update({ status: dbStatus, failure_reason: failureReason || null })
            .eq('id', extId);
          if (error) {
            // Non-fatal: log but don't rollback — UI state is already correct
            console.warn('[resolveExternalTransfer] DB update warning (non-fatal):', error.message || error);
          }
          // Run sync tasks regardless of DB update result
          const syncTasks = [insertNotifications([resolveNotif])];
          if (updatedAcc) syncTasks.push(syncAccount(ext.userId, updatedAcc));
          await Promise.all(syncTasks);
        } catch (err) {
          console.error('[resolveExternalTransfer] Unexpected error:', err);
          // Non-fatal: the UI dispatch already fired — no need to rollback
        }
      })();
    }
  };

  // ─── Virtual Debit Cards ──────────────────────────────────────────────────

  const syncVirtualCardDb = async (card) => {
    if (IS_MOCK_ENV || !card) return;
    try {
      const { error } = await supabase.from('virtual_cards').upsert({
        id: card.id,
        user_id: card.userId,
        label: card.label,
        brand: card.brand,
        theme: card.theme,
        card_number: card.cardNumber,
        expiry: card.expiry,
        cvv: card.cvv,
        holder_name: card.holderName,
        balance: parseFloat(card.balance || 0),
        spending_limit: parseFloat(card.spendingLimit || 5000),
        spent_this_month: parseFloat(card.spentThisMonth || 0),
        status: card.status,
        online_payments: card.onlinePayments !== false,
        international_payments: card.internationalPayments !== false,
        created_at: card.createdAt,
      }, { onConflict: 'id' });
      if (error) {
        console.warn('[virtual_cards] DB upsert notice (non-fatal):', error.message || error);
      }
    } catch {
      // Non-fatal if virtual_cards table isn't migrated yet
    }
  };

  const issueVirtualCard = async ({
    label = 'Online Shopping',
    brand = 'VISA',
    theme = 'obsidian',
    initialFund = 0,
    spendingLimit = 5000,
  } = {}) => {
    if (!currentUser) throw new Error('Must be logged in to issue a virtual card.');
    const userCards = virtualCards.filter((c) => c.userId === currentUser.id && c.status !== 'Terminated');
    if (userCards.length >= 5) {
      throw new Error('Maximum limit of 5 active virtual cards reached.');
    }

    const parsedFund = parseFloat(initialFund || 0);
    const parsedLimit = parseFloat(spendingLimit || 5000);
    if (isNaN(parsedFund) || parsedFund < 0) throw new Error('Enter a valid funding amount.');
    if (isNaN(parsedLimit) || parsedLimit < 50) throw new Error('Monthly spend limit must be at least $50.00.');

    const uAcc = accounts[currentUser.id] || { checking: 0, savings: 0, loan: 0 };
    if (parsedFund > 0 && uAcc.checking < parsedFund) {
      throw new Error('Insufficient funds in your Checking account for initial card funding.');
    }

    const nowIso = new Date().toISOString();
    const timestamp = nowIso.replace('T', ' ').substring(0, 16);
    const cardNumber = generateLuhnCardNumber(brand);
    const last4 = cardNumber.slice(-4);

    const newCard = {
      id: `vcard_${Date.now()}`,
      userId: currentUser.id,
      label: label.trim() || 'Virtual Debit Card',
      brand: brand === 'MASTERCARD' ? 'MASTERCARD' : 'VISA',
      theme,
      cardNumber,
      expiry: generateCardExpiry(),
      cvv: generateCardCvv(),
      holderName: (currentUser.name || 'FINORA MEMBER').toUpperCase(),
      balance: parsedFund,
      spendingLimit: parsedLimit,
      spentThisMonth: 0,
      status: 'Active',
      onlinePayments: true,
      internationalPayments: true,
      createdAt: nowIso,
    };

    const nextCards = [newCard, ...virtualCards];
    setVirtualCards(nextCards);
    saveCachedCards(nextCards);

    let newAcc = null;
    let fundTx = null;
    if (parsedFund > 0) {
      newAcc = { ...uAcc, checking: uAcc.checking - parsedFund };
      setAccounts((prev) => ({ ...prev, [currentUser.id]: newAcc }));
      fundTx = {
        id: `cardfund_${Date.now()}`,
        timestamp,
        type: 'withdraw',
        category: 'Card Top-Up',
        senderId: currentUser.id,
        senderName: currentUser.name,
        senderAccount: currentUser.accountNo,
        recipientId: null,
        recipientName: `Finora Virtual Card (•••• ${last4})`,
        recipientAccount: `CARD-${last4}`,
        amount: parsedFund,
        status: 'Completed',
        note: `Initial funding for ${newCard.label} (•••• ${last4})`,
      };
      setTransactions((prev) => [fundTx, ...prev]);
    }

    const issueNotif = {
      id: `notif_card_${Date.now()}`,
      userId: currentUser.id,
      type: 'admin_funded',
      title: 'Virtual Card Issued',
      message: `${newCard.brand} virtual card (${newCard.label} •••• ${last4}) is now active${parsedFund > 0 ? ` with $${parsedFund.toLocaleString('en-US', { minimumFractionDigits: 2 })} loaded` : ''}.`,
      timestamp,
      read: false,
    };
    setNotifications((prev) => [issueNotif, ...prev]);

    dispatchSuccess({
      title: 'Virtual Card Issued',
      message: `${newCard.label} (•••• ${last4}) is ready to use.`,
    });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          await syncVirtualCardDb(newCard);
          const tasks = [insertNotifications([issueNotif])];
          if (newAcc) tasks.push(syncAccount(currentUser.id, newAcc));
          if (fundTx) {
            tasks.push(
              supabase.from('transactions').insert({
                id: fundTx.id,
                timestamp: fundTx.timestamp,
                type: fundTx.type,
                category: fundTx.category,
                sender_id: fundTx.senderId,
                sender_name: fundTx.senderName,
                sender_account: fundTx.senderAccount,
                recipient_id: null,
                recipient_name: fundTx.recipientName,
                recipient_account: fundTx.recipientAccount,
                amount: fundTx.amount,
                status: fundTx.status,
                note: fundTx.note,
              })
            );
          }
          await Promise.all(tasks);
        } catch (err) {
          console.warn('[issueVirtualCard] Background sync warning (non-fatal):', err.message || err);
        }
      })();
    }

    return newCard;
  };

  const fundVirtualCard = async (cardId, amount) => {
    if (!currentUser) throw new Error('Must be logged in.');
    const card = virtualCards.find((c) => c.id === cardId && c.userId === currentUser.id);
    if (!card) throw new Error('Virtual card not found.');
    if (card.status === 'Terminated') throw new Error('Cannot fund a terminated card.');

    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) throw new Error('Enter a valid amount greater than $0.00.');

    const uAcc = accounts[currentUser.id] || { checking: 0, savings: 0, loan: 0 };
    if (uAcc.checking < parsedAmount) {
      throw new Error('Insufficient funds in your Checking account.');
    }

    const last4 = String(card.cardNumber).slice(-4);
    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const updatedCard = { ...card, balance: parseFloat((card.balance + parsedAmount).toFixed(2)) };
    const newAcc = { ...uAcc, checking: parseFloat((uAcc.checking - parsedAmount).toFixed(2)) };

    const nextCards = virtualCards.map((c) => (c.id === cardId ? updatedCard : c));
    setVirtualCards(nextCards);
    saveCachedCards(nextCards);
    setAccounts((prev) => ({ ...prev, [currentUser.id]: newAcc }));

    const fundTx = {
      id: `cardtop_${Date.now()}`,
      timestamp,
      type: 'withdraw',
      category: 'Card Top-Up',
      senderId: currentUser.id,
      senderName: currentUser.name,
      senderAccount: currentUser.accountNo,
      recipientId: null,
      recipientName: `Finora Card •••• ${last4}`,
      recipientAccount: `CARD-${last4}`,
      amount: parsedAmount,
      status: 'Completed',
      note: `Top-up to ${card.label} (•••• ${last4})`,
    };
    setTransactions((prev) => [fundTx, ...prev]);

    const notif = {
      id: `notif_ctop_${Date.now()}`,
      userId: currentUser.id,
      type: 'transfer_sent',
      title: 'Card Funded',
      message: `$${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} moved from Checking to card •••• ${last4}.`,
      timestamp,
      read: false,
    };
    setNotifications((prev) => [notif, ...prev]);

    dispatchSuccess({
      title: 'Card Topped Up',
      message: `$${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} added to •••• ${last4}.`,
    });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          await Promise.all([
            syncVirtualCardDb(updatedCard),
            syncAccount(currentUser.id, newAcc),
            insertNotifications([notif]),
            supabase.from('transactions').insert({
              id: fundTx.id,
              timestamp: fundTx.timestamp,
              type: fundTx.type,
              category: fundTx.category,
              sender_id: fundTx.senderId,
              sender_name: fundTx.senderName,
              sender_account: fundTx.senderAccount,
              recipient_id: null,
              recipient_name: fundTx.recipientName,
              recipient_account: fundTx.recipientAccount,
              amount: fundTx.amount,
              status: fundTx.status,
              note: fundTx.note,
            }),
          ]);
        } catch (err) {
          console.warn('[fundVirtualCard] Background sync warning (non-fatal):', err.message || err);
        }
      })();
    }

    return updatedCard;
  };

  const unloadVirtualCard = async (cardId, amount) => {
    if (!currentUser) throw new Error('Must be logged in.');
    const card = virtualCards.find((c) => c.id === cardId && c.userId === currentUser.id);
    if (!card) throw new Error('Virtual card not found.');

    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) throw new Error('Enter a valid amount greater than $0.00.');
    if (card.balance < parsedAmount) throw new Error('Insufficient funds on this virtual card.');

    const last4 = String(card.cardNumber).slice(-4);
    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const uAcc = accounts[currentUser.id] || { checking: 0, savings: 0, loan: 0 };
    const updatedCard = { ...card, balance: parseFloat((card.balance - parsedAmount).toFixed(2)) };
    const newAcc = { ...uAcc, checking: parseFloat((uAcc.checking + parsedAmount).toFixed(2)) };

    const nextCards = virtualCards.map((c) => (c.id === cardId ? updatedCard : c));
    setVirtualCards(nextCards);
    saveCachedCards(nextCards);
    setAccounts((prev) => ({ ...prev, [currentUser.id]: newAcc }));

    const unloadTx = {
      id: `cardout_${Date.now()}`,
      timestamp,
      type: 'deposit',
      category: 'Card Unload',
      senderId: null,
      senderName: `Finora Card •••• ${last4}`,
      senderAccount: `CARD-${last4}`,
      recipientId: currentUser.id,
      recipientName: currentUser.name,
      recipientAccount: currentUser.accountNo,
      amount: parsedAmount,
      status: 'Completed',
      note: `Returned funds from ${card.label} (•••• ${last4}) to Checking`,
    };
    setTransactions((prev) => [unloadTx, ...prev]);

    const notif = {
      id: `notif_cout_${Date.now()}`,
      userId: currentUser.id,
      type: 'admin_funded',
      title: 'Card Funds Returned',
      message: `$${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} withdrawn from card •••• ${last4} back to Checking.`,
      timestamp,
      read: false,
    };
    setNotifications((prev) => [notif, ...prev]);

    dispatchSuccess({
      title: 'Funds Returned to Checking',
      message: `$${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} transferred to Checking.`,
    });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          await Promise.all([
            syncVirtualCardDb(updatedCard),
            syncAccount(currentUser.id, newAcc),
            insertNotifications([notif]),
            supabase.from('transactions').insert({
              id: unloadTx.id,
              timestamp: unloadTx.timestamp,
              type: unloadTx.type,
              category: unloadTx.category,
              sender_id: null,
              sender_name: unloadTx.senderName,
              sender_account: unloadTx.senderAccount,
              recipient_id: unloadTx.recipientId,
              recipient_name: unloadTx.recipientName,
              recipient_account: unloadTx.recipientAccount,
              amount: unloadTx.amount,
              status: unloadTx.status,
              note: unloadTx.note,
            }),
          ]);
        } catch (err) {
          console.warn('[unloadVirtualCard] Background sync warning (non-fatal):', err.message || err);
        }
      })();
    }

    return updatedCard;
  };

  const toggleFreezeVirtualCard = async (cardId) => {
    const card = virtualCards.find((c) => c.id === cardId && c.userId === currentUser?.id);
    if (!card) throw new Error('Virtual card not found.');
    const nextStatus = card.status === 'Frozen' ? 'Active' : 'Frozen';
    const updatedCard = { ...card, status: nextStatus };

    const nextCards = virtualCards.map((c) => (c.id === cardId ? updatedCard : c));
    setVirtualCards(nextCards);
    saveCachedCards(nextCards);

    dispatchSuccess({
      title: nextStatus === 'Frozen' ? 'Card Frozen' : 'Card Activated',
      message: `${card.label} (•••• ${String(card.cardNumber).slice(-4)}) is now ${nextStatus.toLowerCase()}.`,
    });

    if (!IS_MOCK_ENV) {
      syncVirtualCardDb(updatedCard).catch(() => {});
    }

    return updatedCard;
  };

  const updateVirtualCardControls = async (cardId, updates) => {
    const card = virtualCards.find((c) => c.id === cardId && c.userId === currentUser?.id);
    if (!card) throw new Error('Virtual card not found.');
    if (updates.spendingLimit !== undefined) {
      const lim = parseFloat(updates.spendingLimit);
      if (isNaN(lim) || lim < 50) throw new Error('Spending limit must be at least $50.00.');
      updates.spendingLimit = lim;
    }

    const updatedCard = { ...card, ...updates };
    const nextCards = virtualCards.map((c) => (c.id === cardId ? updatedCard : c));
    setVirtualCards(nextCards);
    saveCachedCards(nextCards);

    if (!IS_MOCK_ENV) {
      syncVirtualCardDb(updatedCard).catch(() => {});
    }

    return updatedCard;
  };

  const chargeVirtualCard = async (cardId, { merchant, amount, isInternational = false }) => {
    if (!currentUser) throw new Error('Must be logged in.');
    const card = virtualCards.find((c) => c.id === cardId && c.userId === currentUser.id);
    if (!card) throw new Error('Virtual card not found.');

    const cleanMerchant = (merchant || '').trim() || 'Online Merchant';
    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) throw new Error('Enter a valid payment amount.');

    if (card.status === 'Frozen') {
      throw new Error('Declined: This card is frozen. Unfreeze it to authorize payments.');
    }
    if (!card.onlinePayments) {
      throw new Error('Declined: Online & e-commerce payments are disabled in card controls.');
    }
    if (isInternational && !card.internationalPayments) {
      throw new Error('Declined: International payments are disabled in card controls.');
    }
    if (card.spentThisMonth + parsedAmount > card.spendingLimit) {
      throw new Error(`Declined: Exceeds monthly card spend limit of $${card.spendingLimit.toLocaleString('en-US')}.`);
    }
    if (card.balance < parsedAmount) {
      throw new Error('Declined: Insufficient virtual card balance. Top up from Checking first.');
    }

    const last4 = String(card.cardNumber).slice(-4);
    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const updatedCard = {
      ...card,
      balance: parseFloat((card.balance - parsedAmount).toFixed(2)),
      spentThisMonth: parseFloat((card.spentThisMonth + parsedAmount).toFixed(2)),
    };

    const nextCards = virtualCards.map((c) => (c.id === cardId ? updatedCard : c));
    setVirtualCards(nextCards);
    saveCachedCards(nextCards);

    const payTx = {
      id: `cardpay_${Date.now()}`,
      timestamp,
      type: 'withdraw',
      category: 'Card Payment',
      senderId: currentUser.id,
      senderName: currentUser.name,
      senderAccount: `CARD-${last4}`,
      recipientId: null,
      recipientName: cleanMerchant,
      recipientAccount: isInternational ? 'INTL-POS' : 'US-POS',
      amount: parsedAmount,
      status: 'Completed',
      note: `Virtual Card •••• ${last4} purchase at ${cleanMerchant}`,
    };
    setTransactions((prev) => [payTx, ...prev]);

    const notif = {
      id: `notif_cpay_${Date.now()}`,
      userId: currentUser.id,
      type: 'transfer_sent',
      title: `Card Charge: ${cleanMerchant}`,
      message: `$${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} authorized on card •••• ${last4} at ${cleanMerchant}.`,
      timestamp,
      read: false,
    };
    setNotifications((prev) => [notif, ...prev]);

    dispatchSuccess({
      title: 'Card Payment Approved',
      message: `$${parsedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} paid to ${cleanMerchant}.`,
    });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          await Promise.all([
            syncVirtualCardDb(updatedCard),
            insertNotifications([notif]),
            supabase.from('transactions').insert({
              id: payTx.id,
              timestamp: payTx.timestamp,
              type: payTx.type,
              category: payTx.category,
              sender_id: payTx.senderId,
              sender_name: payTx.senderName,
              sender_account: payTx.senderAccount,
              recipient_id: null,
              recipient_name: payTx.recipientName,
              recipient_account: payTx.recipientAccount,
              amount: payTx.amount,
              status: payTx.status,
              note: payTx.note,
            }),
          ]);
        } catch (err) {
          console.warn('[chargeVirtualCard] Background sync warning (non-fatal):', err.message || err);
        }
      })();
    }

    return payTx;
  };

  const terminateVirtualCard = async (cardId) => {
    if (!currentUser) throw new Error('Must be logged in.');
    const card = virtualCards.find((c) => c.id === cardId && c.userId === currentUser.id);
    if (!card) throw new Error('Virtual card not found.');

    const last4 = String(card.cardNumber).slice(-4);
    const refundAmount = parseFloat(card.balance || 0);
    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 16);

    const nextCards = virtualCards.filter((c) => c.id !== cardId);
    setVirtualCards(nextCards);
    saveCachedCards(nextCards);

    let newAcc = null;
    let refundTx = null;
    if (refundAmount > 0) {
      const uAcc = accounts[currentUser.id] || { checking: 0, savings: 0, loan: 0 };
      newAcc = { ...uAcc, checking: parseFloat((uAcc.checking + refundAmount).toFixed(2)) };
      setAccounts((prev) => ({ ...prev, [currentUser.id]: newAcc }));
      refundTx = {
        id: `cardclose_${Date.now()}`,
        timestamp,
        type: 'deposit',
        category: 'Card Refund',
        senderId: null,
        senderName: `Finora Card •••• ${last4}`,
        senderAccount: `CARD-${last4}`,
        recipientId: currentUser.id,
        recipientName: currentUser.name,
        recipientAccount: currentUser.accountNo,
        amount: refundAmount,
        status: 'Completed',
        note: `Auto-refund upon closing virtual card •••• ${last4}`,
      };
      setTransactions((prev) => [refundTx, ...prev]);
    }

    dispatchSuccess({
      title: 'Virtual Card Closed',
      message: refundAmount > 0
        ? `Card •••• ${last4} closed and $${refundAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} returned to Checking.`
        : `Card •••• ${last4} has been permanently closed.`,
    });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          const tasks = [
            supabase.from('virtual_cards').update({ status: 'Terminated', balance: 0 }).eq('id', cardId),
          ];
          if (newAcc) tasks.push(syncAccount(currentUser.id, newAcc));
          if (refundTx) {
            tasks.push(
              supabase.from('transactions').insert({
                id: refundTx.id,
                timestamp: refundTx.timestamp,
                type: refundTx.type,
                category: refundTx.category,
                sender_id: null,
                sender_name: refundTx.senderName,
                sender_account: refundTx.senderAccount,
                recipient_id: refundTx.recipientId,
                recipient_name: refundTx.recipientName,
                recipient_account: refundTx.recipientAccount,
                amount: refundTx.amount,
                status: refundTx.status,
                note: refundTx.note,
              })
            );
          }
          await Promise.all(tasks);
        } catch (err) {
          console.warn('[terminateVirtualCard] Background sync warning (non-fatal):', err.message || err);
        }
      })();
    }
  };

  // ─── Admin: Simulated Transaction History Generator & Manager ─────────────

  const persistSimState = (txList) => {
    const simOnly = txList.filter(isSimulatedRecord);
    saveCachedSimRecords(simOnly);
    const meta = {};
    simOnly.forEach((tx) => {
      meta[tx.id] = {
        simCategory: tx.simCategory,
        batchId: tx.batchId,
        batchLabel: tx.batchLabel,
        targetUserId: tx.targetUserId,
        isArchived: Boolean(tx.isArchived),
        generatedBy: tx.generatedBy,
      };
    });
    saveSimMeta(meta);
  };

  const generateSimulatedHistory = async ({
    targetUsers = [],
    countPerUser = 10,
    categories = [],
    dateFrom = '',
    dateTo = '',
    minAmount = '',
    maxAmount = '',
    statusMode = 'realistic',
    batchLabel = '',
  }) => {
    if (!currentUser || currentUser.role !== 'admin') {
      throw new Error('Only administrators can generate simulated transaction histories.');
    }
    const validTargets = Array.isArray(targetUsers)
      ? targetUsers.filter((u) => u?.id)
      : [];
    if (validTargets.length === 0) {
      throw new Error('Select at least one registered user.');
    }

    const generatedBatches = [];
    let allNewRecords = [];

    for (const targetUser of validTargets) {
      const batchResult = generateSimulatedBatch({
        targetUser,
        count: countPerUser,
        categories,
        dateFrom,
        dateTo,
        minAmount,
        maxAmount,
        statusMode,
        batchLabel,
        generatedBy: currentUser.email || 'admin',
      });
      generatedBatches.push({
        batchId: batchResult.batchId,
        batchLabel: batchResult.batchLabel,
        userId: targetUser.id,
        count: batchResult.records.length,
      });
      allNewRecords = allNewRecords.concat(batchResult.records);
    }

    allNewRecords.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    setTransactions((prev) => {
      const merged = dedupeById([...allNewRecords, ...prev]);
      persistSimState(merged);
      return merged;
    });

    dispatchSuccess({
      title: 'Simulated History Generated',
      message: `Generated ${allNewRecords.length} simulated records across ${validTargets.length} ${validTargets.length === 1 ? 'user' : 'users'} (0 balance impact).`,
    });

    if (!IS_MOCK_ENV && allNewRecords.length > 0) {
      (async () => {
        try {
          const fullRows = allNewRecords.map((tx) => ({
            id: tx.id,
            timestamp: tx.timestamp,
            type: tx.type,
            category: tx.category,
            sender_id: tx.senderId,
            sender_name: tx.senderName,
            sender_account: tx.senderAccount,
            recipient_id: tx.recipientId,
            recipient_name: tx.recipientName,
            recipient_account: tx.recipientAccount,
            amount: tx.amount,
            status: tx.status,
            note: tx.note,
            failure_reason: tx.failureReason || null,
            is_simulated: true,
            record_classification: 'simulated',
            sim_category: tx.simCategory,
            batch_id: tx.batchId,
            batch_label: tx.batchLabel,
            target_user_id: tx.targetUserId,
            is_archived: false,
            generated_by: tx.generatedBy,
          }));

          const { error: fullErr } = await supabase.from('transactions').insert(fullRows);
          if (fullErr) {
            // Fallback to existing base schema columns while keeping permanent sim_ ID prefix
            const baseRows = allNewRecords.map((tx) => ({
              id: tx.id,
              timestamp: tx.timestamp,
              type: tx.type,
              category: tx.category,
              sender_id: tx.senderId,
              sender_name: tx.senderName,
              sender_account: tx.senderAccount,
              recipient_id: tx.recipientId,
              recipient_name: tx.recipientName,
              recipient_account: tx.recipientAccount,
              amount: tx.amount,
              status: tx.status,
              note: tx.note,
              failure_reason: tx.failureReason || null,
            }));
            const { error: baseErr } = await supabase.from('transactions').insert(baseRows);
            if (baseErr) {
              console.warn('[generateSimulatedHistory] DB insert notice (non-fatal):', baseErr.message || baseErr);
            }
          }
        } catch (err) {
          console.warn('[generateSimulatedHistory] Background sync warning (non-fatal):', err.message || err);
        }
      })();
    }

    return {
      batches: generatedBatches,
      records: allNewRecords,
    };
  };

  const updateSimulatedTransaction = async (txId, updates = {}) => {
    const existing = transactions.find((t) => t.id === txId);
    if (!existing) throw new Error('Transaction record not found.');
    if (!isSimulatedRecord(existing)) {
      throw new Error('Genuine financial records are protected and cannot be edited.');
    }

    const parsedAmount =
      updates.amount !== undefined ? parseFloat(updates.amount) : existing.amount;
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      throw new Error('Enter a valid amount greater than $0.00.');
    }

    const isCredit = existing.recipientId && existing.recipientId === existing.targetUserId;
    const updatedTx = {
      ...existing,
      amount: Math.round(parsedAmount * 100) / 100,
      status: ['Completed', 'Pending', 'Failed'].includes(updates.status)
        ? updates.status
        : existing.status,
      note: updates.note !== undefined ? String(updates.note) : existing.note,
      timestamp: updates.timestamp || existing.timestamp,
      category: updates.category || existing.category,
      simCategory: updates.simCategory || existing.simCategory,
      failureReason:
        (updates.status || existing.status) === 'Failed'
          ? (updates.failureReason || existing.failureReason || 'Authorization declined by clearing network.')
          : null,
      senderName: isCredit && updates.counterpartyName !== undefined
        ? updates.counterpartyName
        : existing.senderName,
      senderAccount: isCredit && updates.counterpartyAccount !== undefined
        ? updates.counterpartyAccount
        : existing.senderAccount,
      recipientName: !isCredit && updates.counterpartyName !== undefined
        ? updates.counterpartyName
        : existing.recipientName,
      recipientAccount: !isCredit && updates.counterpartyAccount !== undefined
        ? updates.counterpartyAccount
        : existing.recipientAccount,
      // Enforce immutable simulation classification
      isSimulated: true,
      classification: 'simulated',
    };

    setTransactions((prev) => {
      const next = prev.map((t) => (t.id === txId ? updatedTx : t));
      persistSimState(next);
      return next;
    });

    dispatchSuccess({
      title: 'Simulated Record Updated',
      message: `Updated ${txId} (real account balances remain untouched).`,
    });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          await supabase
            .from('transactions')
            .update({
              amount: updatedTx.amount,
              status: updatedTx.status,
              note: updatedTx.note,
              timestamp: updatedTx.timestamp,
              category: updatedTx.category,
              sender_name: updatedTx.senderName,
              sender_account: updatedTx.senderAccount,
              recipient_name: updatedTx.recipientName,
              recipient_account: updatedTx.recipientAccount,
              failure_reason: updatedTx.failureReason,
            })
            .eq('id', txId);
        } catch (err) {
          console.warn('[updateSimulatedTransaction] DB sync notice (non-fatal):', err.message || err);
        }
      })();
    }

    return updatedTx;
  };

  const setSimulatedArchiveStatus = async (txIds = [], archived = true) => {
    const idSet = new Set(Array.isArray(txIds) ? txIds : [txIds]);
    const eligibleIds = transactions
      .filter((t) => idSet.has(t.id) && isSimulatedRecord(t))
      .map((t) => t.id);

    if (eligibleIds.length === 0) {
      throw new Error('Only simulated records are eligible for archiving.');
    }

    const eligibleSet = new Set(eligibleIds);
    setTransactions((prev) => {
      const next = prev.map((t) =>
        eligibleSet.has(t.id) ? { ...t, isArchived: Boolean(archived) } : t
      );
      persistSimState(next);
      return next;
    });

    dispatchSuccess({
      title: archived ? 'Records Archived' : 'Records Restored',
      message: `${eligibleIds.length} simulated ${eligibleIds.length === 1 ? 'record' : 'records'} ${archived ? 'archived' : 'restored'}.`,
    });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          await supabase
            .from('transactions')
            .update({ is_archived: Boolean(archived) })
            .in('id', eligibleIds);
        } catch (err) {
          console.warn('[setSimulatedArchiveStatus] DB sync notice (non-fatal):', err.message || err);
        }
      })();
    }

    return eligibleIds.length;
  };

  const deleteSimulatedTransactions = async (txIds = []) => {
    const idSet = new Set(Array.isArray(txIds) ? txIds : [txIds]);
    const eligibleIds = transactions
      .filter((t) => idSet.has(t.id) && isSimulatedRecord(t))
      .map((t) => t.id);

    if (eligibleIds.length === 0) {
      throw new Error('Only simulated records are eligible for deletion. Genuine records remain protected.');
    }

    const eligibleSet = new Set(eligibleIds);
    setTransactions((prev) => {
      const next = prev.filter((t) => !eligibleSet.has(t.id));
      persistSimState(next);
      return next;
    });

    dispatchSuccess({
      title: 'Simulated Records Deleted',
      message: `Removed ${eligibleIds.length} simulated ${eligibleIds.length === 1 ? 'record' : 'records'} (genuine balances & records untouched).`,
    });

    if (!IS_MOCK_ENV) {
      (async () => {
        try {
          await supabase.from('transactions').delete().in('id', eligibleIds);
        } catch (err) {
          console.warn('[deleteSimulatedTransactions] DB delete notice (non-fatal):', err.message || err);
        }
      })();
    }

    return eligibleIds.length;
  };

  return (
    <BankingContext.Provider
      value={{
        accounts, savingsMeta, transactions, loans, notifications, settings, moneyRequests, externalTransfers, virtualCards, lastFundedAt,
        bankingLoading,
        getUserBalances, getVisibleTransactions, lookupUserByIdentifier,
        transferFunds, mintCurrency, toggleTransactionStatus,
        manageSavingsDeposit, simulateInterestAccrual,
        applyForLoan, approveLoan, rejectLoan, repayLoanInstallment,
        createMoneyRequest,
        submitExternalTransfer, resolveExternalTransfer,
        issueVirtualCard, fundVirtualCard, unloadVirtualCard, toggleFreezeVirtualCard,
        updateVirtualCardControls, chargeVirtualCard, terminateVirtualCard,
        generateSimulatedHistory, updateSimulatedTransaction, setSimulatedArchiveStatus, deleteSimulatedTransactions,
        markNotificationRead, markAllNotificationsRead,
        updateSettings,
      }}
    >
      {children}
    </BankingContext.Provider>
  );
}

export function useBanking() {
  return useContext(BankingContext);
}
