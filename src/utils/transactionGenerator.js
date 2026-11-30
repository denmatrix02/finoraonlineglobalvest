/**
 * Finora Simulated Transaction History Engine
 * Generates permanently identifiable simulated banking records across 9 categories.
 * Simulated records MUST NEVER modify actual user account balances.
 */

export const SIM_CATEGORIES = [
  {
    id: 'deposit',
    label: 'Deposits',
    txType: 'deposit',
    direction: 'credit',
    categoryLabel: 'Deposits',
    defaultMin: 150,
    defaultMax: 4800,
    counterparties: [
      { name: 'ACH Direct Deposit · Payroll', account: 'ACH-0260095', notes: ['Bi-weekly payroll deposit', 'Direct payroll credit', 'Employer ACH settlement'] },
      { name: 'Fedwire Clearing Network', account: 'FW-02100021', notes: ['Incoming wire deposit', 'Domestic Fedwire clearing', 'Verified bank wire top-up'] },
      { name: 'Finora ATM Cash Deposit', account: 'ATM-NYC-409', notes: ['ATM cash deposit — Midtown NY', 'ATM branch cash top-up'] },
      { name: 'U.S. Treasury · SSA Benefit', account: 'SSA-TREAS-310', notes: ['Monthly SSA benefit credit', 'Treasury direct deposit'] },
    ],
  },
  {
    id: 'withdrawal',
    label: 'Withdrawals',
    txType: 'withdraw',
    direction: 'debit',
    categoryLabel: 'Withdrawals',
    defaultMin: 40,
    defaultMax: 900,
    counterparties: [
      { name: 'Finora ATM · Manhattan #104', account: 'ATM-NY-104', notes: ['ATM cash withdrawal', 'Branch ATM cash dispense'] },
      { name: 'Chase ATM Network #882', account: 'ATM-OUT-882', notes: ['Out-of-network ATM withdrawal', 'Cash withdrawal'] },
      { name: 'Teller Counter Cash Out', account: 'BR-NYC-012', notes: ['Branch cash withdrawal', 'Cash disbursement'] },
    ],
  },
  {
    id: 'internal_transfer',
    label: 'Internal Transfers',
    txType: 'transfer',
    direction: 'mixed',
    categoryLabel: 'Internal Transfers',
    defaultMin: 25,
    defaultMax: 1500,
    counterparties: [
      { name: 'Marcus Vance', account: 'ACC-749102', notes: ['Shared expenses split', 'Apartment utilities split', 'Lunch reimbursement'] },
      { name: 'Elena Rostova', account: 'ACC-612049', notes: ['Family transfer', 'Monthly allowance transfer', 'Gift settlement'] },
      { name: 'Devon Brooks', account: 'ACC-381920', notes: ['Project freelance milestone', 'Consultation reimbursement'] },
      { name: 'Claire Bennett', account: 'ACC-905312', notes: ['Travel accommodation share', 'Dinner & tickets split'] },
    ],
  },
  {
    id: 'external_transfer',
    label: 'External Transfers',
    txType: 'withdraw',
    direction: 'debit',
    categoryLabel: 'External Transfers',
    defaultMin: 120,
    defaultMax: 3500,
    counterparties: [
      { name: 'JPMorgan Chase · Ext Wire', account: 'EXT-02100021', notes: ['Outbound domestic bank wire', 'External ACH settlement'] },
      { name: 'Bank of America · ACH Out', account: 'EXT-02600959', notes: ['External checking transfer', 'Outbound ACH bank transfer'] },
      { name: 'Citibank N.A. · Swift Transfer', account: 'CITIUS33-884', notes: ['International SWIFT wire transfer', 'Cross-border settlement'] },
      { name: 'Wells Fargo · Clearing', account: 'EXT-12100024', notes: ['External bank settlement', 'Wire transfer out'] },
    ],
  },
  {
    id: 'card_payment',
    label: 'Card Payments',
    txType: 'withdraw',
    direction: 'debit',
    categoryLabel: 'Card Payments',
    defaultMin: 6,
    defaultMax: 320,
    counterparties: [
      { name: 'Whole Foods Market', account: 'POS-WFM-412', notes: ['Visa contactless POS purchase', 'Grocery checkout'] },
      { name: 'Delta Air Lines', account: 'POS-DAL-901', notes: ['Airline booking card charge', 'In-flight / ticket purchase'] },
      { name: 'Starbucks Coffee', account: 'POS-SBX-118', notes: ['Apple Pay tap purchase', 'POS coffee & pastry'] },
      { name: 'Shell Service Station', account: 'POS-SHL-305', notes: ['Fuel pump card authorization', 'Fuel & convenience POS'] },
      { name: 'Target Retail Store', account: 'POS-TGT-720', notes: ['In-store debit purchase', 'Retail goods checkout'] },
    ],
  },
  {
    id: 'online_purchase',
    label: 'Online Purchases',
    txType: 'withdraw',
    direction: 'debit',
    categoryLabel: 'Online Purchases',
    defaultMin: 9.99,
    defaultMax: 480,
    counterparties: [
      { name: 'Amazon Marketplace', account: 'ECOM-AMZ-01', notes: ['Online order checkout', 'Prime digital order'] },
      { name: 'Apple Services', account: 'ECOM-APL-09', notes: ['App Store & iCloud billing', 'Online hardware purchase'] },
      { name: 'Netflix Subscription', account: 'ECOM-NFLX-4', notes: ['Monthly streaming plan', 'Recurring digital subscription'] },
      { name: 'Uber Eats', account: 'ECOM-UBER-7', notes: ['Online food delivery order', 'Digital wallet checkout'] },
      { name: 'Adobe Creative Cloud', account: 'ECOM-ADBE-2', notes: ['Monthly software subscription', 'SaaS renewal'] },
    ],
  },
  {
    id: 'refund',
    label: 'Refunds',
    txType: 'deposit',
    direction: 'credit',
    categoryLabel: 'Refunds',
    defaultMin: 12,
    defaultMax: 450,
    counterparties: [
      { name: 'Amazon Return Refund', account: 'REF-AMZ-331', notes: ['Returned item refund credit', 'Order cancellation refund'] },
      { name: 'Delta Air Lines Refund', account: 'REF-DAL-518', notes: ['Flight fare adjustment credit', 'Ticket refund settlement'] },
      { name: 'Best Buy Merchant Credit', account: 'REF-BBY-104', notes: ['Merchant refund reversal', 'POS return credit'] },
      { name: 'Uber Dispute Adjustment', account: 'REF-UBR-882', notes: ['Billing adjustment credit', 'Duplicate charge refund'] },
    ],
  },
  {
    id: 'bill_payment',
    label: 'Bill Payments',
    txType: 'withdraw',
    direction: 'debit',
    categoryLabel: 'Bill Payments',
    defaultMin: 45,
    defaultMax: 1650,
    counterparties: [
      { name: 'ConEdison Electric Utility', account: 'BILL-CONED-9', notes: ['Monthly electricity bill autopay', 'Utility statement payment'] },
      { name: 'Verizon Wireless', account: 'BILL-VZW-441', notes: ['Mobile & fiber plan autopay', 'Monthly telecom bill'] },
      { name: 'Metro Residential Management', account: 'BILL-RENT-02', notes: ['Monthly apartment lease autopay', 'Scheduled rent payment'] },
      { name: 'State Farm Insurance', account: 'BILL-SFI-615', notes: ['Auto & renters policy premium', 'Monthly insurance billing'] },
    ],
  },
  {
    id: 'bank_charge',
    label: 'Bank Charges',
    txType: 'withdraw',
    direction: 'debit',
    categoryLabel: 'Bank Charges',
    defaultMin: 2.5,
    defaultMax: 45,
    counterparties: [
      { name: 'Finora Wire Desk Fee', account: 'FEE-WIRE-01', notes: ['Domestic wire clearing service fee', 'Priority settlement charge'] },
      { name: 'FX Currency Desk', account: 'FEE-FX-003', notes: ['Cross-border FX conversion fee', 'International network assessment'] },
      { name: 'ATM Network Operator Fee', account: 'FEE-ATM-012', notes: ['Out-of-network ATM operator surcharge', 'ATM terminal usage fee'] },
      { name: 'Express Statement Service', account: 'FEE-SVC-008', notes: ['Certified paper statement courier fee', 'Account service charge'] },
    ],
  },
];

export const SIM_CATEGORY_MAP = Object.fromEntries(SIM_CATEGORIES.map((c) => [c.id, c]));

/**
 * Permanently identifies whether a transaction record is simulated/testing data.
 */
export function isSimulatedRecord(tx) {
  if (!tx) return false;
  return Boolean(
    tx.isSimulated === true ||
    tx.is_simulated === true ||
    tx.classification === 'simulated' ||
    tx.record_classification === 'simulated' ||
    String(tx.id || '').startsWith('sim_')
  );
}

function randomBetween(min, max) {
  const low = Math.max(0.5, Number(min) || 1);
  const high = Math.max(low + 0.5, Number(max) || low + 100);
  const val = low + Math.random() * (high - low);
  return Math.round(val * 100) / 100;
}

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function pickStatus(statusMode = 'realistic') {
  if (statusMode === 'completed') return 'Completed';
  if (statusMode === 'pending_heavy') {
    const r = Math.random();
    if (r < 0.6) return 'Completed';
    if (r < 0.9) return 'Pending';
    return 'Failed';
  }
  // Realistic mix: 84% Completed, 10% Pending, 6% Failed
  const r = Math.random();
  if (r < 0.84) return 'Completed';
  if (r < 0.94) return 'Pending';
  return 'Failed';
}

const SIM_FAILURE_REASONS = [
  'POS authorization declined — card issuer verification failed.',
  'Security hold — transaction flagged for verification check.',
  'Clearing gateway timeout — please retry transfer.',
];

/**
 * Generates a batch of strictly tagged simulated transactions assigned to a specific user.
 * NEVER touches real account balances.
 */
export function generateSimulatedBatch({
  targetUser,
  count = 10,
  categories = [],
  dateFrom,
  dateTo,
  minAmount,
  maxAmount,
  statusMode = 'realistic',
  batchLabel = '',
  generatedBy = 'admin',
}) {
  if (!targetUser?.id) {
    throw new Error('Target registered user must be selected.');
  }

  const safeCount = Math.min(200, Math.max(1, parseInt(count, 10) || 10));
  const selectedIds = Array.isArray(categories) && categories.length > 0
    ? categories.filter((id) => Boolean(SIM_CATEGORY_MAP[id]))
    : SIM_CATEGORIES.map((c) => c.id);

  if (selectedIds.length === 0) {
    throw new Error('Select at least one transaction category.');
  }

  const nowMs = Date.now();
  const endMs = dateTo ? new Date(`${dateTo}T23:59:59`).getTime() : nowMs;
  const startMs = dateFrom
    ? new Date(`${dateFrom}T00:00:00`).getTime()
    : endMs - 90 * 24 * 60 * 60 * 1000;
  const rangeStart = Math.min(startMs, endMs);
  const rangeEnd = Math.max(startMs, endMs);

  const randToken = Math.random().toString(36).substring(2, 6);
  const batchId = `batch_${nowMs}_${randToken}`;
  const cleanBatchLabel = (batchLabel || '').trim() || `Batch ${new Date(nowMs).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;

  const useCustomMin = minAmount !== '' && minAmount !== null && minAmount !== undefined && !isNaN(parseFloat(minAmount));
  const useCustomMax = maxAmount !== '' && maxAmount !== null && maxAmount !== undefined && !isNaN(parseFloat(maxAmount));

  const records = [];
  for (let i = 0; i < safeCount; i++) {
    const catId = selectedIds[i % selectedIds.length]; // even spread across selected categories
    const cat = SIM_CATEGORY_MAP[catId];
    const cp = pickRandom(cat.counterparties);
    const note = pickRandom(cp.notes);

    const low = useCustomMin ? parseFloat(minAmount) : cat.defaultMin;
    const high = useCustomMax ? parseFloat(maxAmount) : cat.defaultMax;
    const amount = randomBetween(low, Math.max(low + 1, high));

    const tsMs = rangeStart + Math.floor(Math.random() * Math.max(60000, rangeEnd - rangeStart));
    const timestamp = new Date(tsMs).toISOString().replace('T', ' ').substring(0, 16);

    const isCredit =
      cat.direction === 'credit' ||
      (cat.direction === 'mixed' && Math.random() >= 0.55);

    const status = pickStatus(statusMode);
    const idSuffix = String(i + 1).padStart(3, '0');
    const txId = `sim_${nowMs}_${idSuffix}_${Math.random().toString(36).substring(2, 6)}`;

    // Associate strictly with the single authenticated target user ID (counterparty stays non-FK null)
    const senderId = isCredit ? null : targetUser.id;
    const recipientId = isCredit ? targetUser.id : null;

    records.push({
      id: txId,
      timestamp,
      type: cat.txType,
      category: cat.categoryLabel,
      senderId,
      senderName: isCredit ? cp.name : targetUser.name,
      senderAccount: isCredit ? cp.account : targetUser.accountNo,
      recipientId,
      recipientName: isCredit ? targetUser.name : cp.name,
      recipientAccount: isCredit ? targetUser.accountNo : cp.account,
      amount,
      status,
      note,
      failureReason: status === 'Failed' ? pickRandom(SIM_FAILURE_REASONS) : null,
      // Permanent simulation metadata
      isSimulated: true,
      classification: 'simulated',
      simCategory: cat.id,
      batchId,
      batchLabel: cleanBatchLabel,
      targetUserId: targetUser.id,
      isArchived: false,
      generatedBy,
    });
  }

  // Shuffle slightly on category distribution then sort newest-first
  records.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

  return {
    batchId,
    batchLabel: cleanBatchLabel,
    records,
  };
}
