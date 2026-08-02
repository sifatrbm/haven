// Haven — main application logic. Vanilla JS, zero third-party dependencies.
'use strict';

const Haven = (() => {
  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));
  const screenEl = () => $('#screen');

  const DEFAULT_SETTINGS = {
    currency: 'USD',
    theme: 'auto',
    lockTimeoutMinutes: 5,
    createdAt: null,
  };

  const DEFAULT_CATEGORIES = [
    { name: 'Salary', group: 'Income', icon: '💰' },
    { name: 'Other Income', group: 'Income', icon: '💵' },
    { name: 'Rent & Mortgage', group: 'Housing', icon: '🏠' },
    { name: 'Utilities', group: 'Housing', icon: '💡' },
    { name: 'Groceries', group: 'Food', icon: '🛒' },
    { name: 'Dining Out', group: 'Food', icon: '🍽️' },
    { name: 'Transport', group: 'Transport', icon: '🚗' },
    { name: 'Shopping', group: 'Shopping', icon: '🛍️' },
    { name: 'Entertainment', group: 'Entertainment', icon: '🎬' },
    { name: 'Health & Fitness', group: 'Health', icon: '💊' },
    { name: 'Subscriptions', group: 'Bills', icon: '🔁' },
    { name: 'Insurance', group: 'Bills', icon: '🛡️' },
    { name: 'Savings & Investing', group: 'Savings', icon: '📈' },
    { name: 'Other', group: 'Other', icon: '❔' },
  ];

  const ACCOUNT_TYPES = [
    { id: 'checking', label: 'Checking', liability: false },
    { id: 'savings', label: 'Savings', liability: false },
    { id: 'investment', label: 'Investment', liability: false },
    { id: 'property', label: 'Property / Asset', liability: false },
    { id: 'credit', label: 'Credit Card', liability: true },
    { id: 'loan', label: 'Loan', liability: true },
  ];

  // ---------------------------------------------------------------- state
  let key = null;
  let unlocked = false;
  let State = { accounts: [], transactions: [], categories: [], budgets: [], goals: [], merchantMap: {}, settings: { ...DEFAULT_SETTINGS } };
  let route = 'dashboard';
  let txMonthCursor = monthKey(new Date());
  let budgetMonthCursor = monthKey(new Date());
  let inactivityTimer = null;
  let deferredInstallPrompt = null;

  // ---------------------------------------------------------------- utils
  function monthKey(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
  function shiftMonth(mk, delta) {
    const [y, m] = mk.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    return monthKey(d);
  }
  function monthLabel(mk) {
    const [y, m] = mk.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  }
  function shortMonthLabel(mk) {
    const [y, m] = mk.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'short' });
  }
  function todayISO() { return new Date().toISOString().slice(0, 10); }
  function fmtMoney(v, opts = {}) {
    const cur = State.settings.currency || 'USD';
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur, maximumFractionDigits: opts.compact ? 0 : 2, notation: opts.compact ? 'compact' : 'standard' }).format(v);
    } catch (e) {
      return (v < 0 ? '-' : '') + '$' + Math.abs(v).toFixed(2);
    }
  }
  function fmtDate(iso) {
    const d = new Date(iso + 'T00:00:00');
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2200);
  }
  function catById(id) { return State.categories.find(c => c.id === id); }
  function accById(id) { return State.accounts.find(a => a.id === id); }
  function accountTypeInfo(id) { return ACCOUNT_TYPES.find(t => t.id === id) || ACCOUNT_TYPES[0]; }

  // ---------------------------------------------------------------- persistence
  async function persist(store, record) {
    const payload = await Haven_Crypto.encrypt(key, record);
    await Haven_DB.put(store, { id: record.id, payload });
  }
  async function removePersisted(store, id) {
    await Haven_DB.remove(store, id);
  }
  async function loadAllDecrypted(store) {
    const rows = await Haven_DB.getAll(store);
    const out = [];
    for (const row of rows) {
      try { out.push(await Haven_Crypto.decrypt(key, row.payload)); }
      catch (e) { console.error('Failed to decrypt record in', store, e); }
    }
    return out;
  }

  async function saveAccount(acc) { State.accounts = upsert(State.accounts, acc); await persist('accounts', acc); }
  async function saveTransaction(tx) { State.transactions = upsert(State.transactions, tx); await persist('transactions', tx); }
  async function saveCategory(cat) { State.categories = upsert(State.categories, cat); await persist('categories', cat); }
  async function saveBudget(b) { State.budgets = upsert(State.budgets, b); await persist('budgets', b); }
  async function saveGoal(g) { State.goals = upsert(State.goals, g); await persist('goals', g); }
  async function saveMerchantMap() {
    const rec = { id: 'map', map: State.merchantMap };
    await persist('merchantMap', rec);
  }
  async function saveSettings() {
    const rec = { id: 'settings', ...State.settings };
    await persist('meta', rec);
  }

  function upsert(list, record) {
    const i = list.findIndex(x => x.id === record.id);
    if (i === -1) return [...list, record];
    const copy = list.slice(); copy[i] = record; return copy;
  }

  async function deleteAccount(id) {
    State.accounts = State.accounts.filter(a => a.id !== id);
    await removePersisted('accounts', id);
  }
  async function deleteTransaction(id) {
    State.transactions = State.transactions.filter(t => t.id !== id);
    await removePersisted('transactions', id);
  }
  async function deleteGoal(id) {
    State.goals = State.goals.filter(g => g.id !== id);
    await removePersisted('goals', id);
  }

  // ---------------------------------------------------------------- auth / onboarding
  async function boot() {
    await Haven_DB.open();
    const metaRows = await Haven_DB.getAll('meta');
    const auth = metaRows.find(r => r.id === 'auth');
    if (!auth) showOnboarding();
    else showUnlock();
    registerServiceWorker();
    setupInstallPrompt();
    watchOffline();
  }

  function showOnboarding() {
    render(`
      <div class="lock-screen">
        ${brandMark()}
        <h1>Welcome to Haven</h1>
        <p class="sub">Your money, kept private. Everything you enter is encrypted on this device with a passphrase only you know — nothing is ever uploaded anywhere.</p>
        <form class="lock-form" id="onboard-form">
          <input class="field" type="password" id="p1" placeholder="Create a passphrase" autocomplete="new-password" required minlength="8">
          <input class="field" type="password" id="p2" placeholder="Confirm passphrase" autocomplete="new-password" required minlength="8">
          <p class="error-text" id="onboard-error"></p>
          <button class="btn block" type="submit">Create my private vault</button>
          <p class="hint-text">Use at least 8 characters. There is no "forgot passphrase" — if you lose it, your data can't be recovered. Consider writing it down somewhere safe.</p>
        </form>
      </div>
    `, false);
    $('#onboard-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const p1 = $('#p1').value, p2 = $('#p2').value;
      const err = $('#onboard-error');
      if (p1.length < 8) { err.textContent = 'Passphrase must be at least 8 characters.'; return; }
      if (p1 !== p2) { err.textContent = 'Passphrases do not match.'; return; }
      err.textContent = '';
      await createVault(p1);
    });
  }

  async function createVault(passphrase) {
    const salt = Haven_Crypto.randomSaltB64();
    key = await Haven_Crypto.deriveKey(passphrase, salt);
    const verifier = await Haven_Crypto.encrypt(key, { v: 'haven-verify', t: Date.now() });
    const authRecord = { id: 'auth', salt, verifier, iterations: Haven_Crypto.SECURITY_PARAMS.PBKDF2_ITERATIONS, createdAt: Date.now() };
    // meta.auth stored unencrypted-wrapper (salt isn't secret; verifier is opaque ciphertext)
    await Haven_DB.put('meta', authRecord);
    State.settings = { ...DEFAULT_SETTINGS, createdAt: Date.now() };
    await saveSettings();
    for (const c of DEFAULT_CATEGORIES) {
      const cat = { id: Haven_Crypto.uuid(), name: c.name, group: c.group, icon: c.icon };
      await saveCategory(cat);
    }
    unlocked = true;
    enterApp();
    toast('Vault created. Add your first account to get started.');
    setTimeout(() => openAccountSheet(), 400);
  }

  function showUnlock(message) {
    render(`
      <div class="lock-screen">
        ${brandMark()}
        <h1>Welcome back</h1>
        <p class="sub">${message || 'Enter your passphrase to unlock your data.'}</p>
        <form class="lock-form" id="unlock-form">
          <input class="field" type="password" id="up" placeholder="Passphrase" autocomplete="current-password" autofocus required>
          <p class="error-text" id="unlock-error"></p>
          <button class="btn block" type="submit">Unlock</button>
        </form>
        <button class="btn secondary small" id="reset-link" style="margin-top:20px;">I forgot my passphrase / start over</button>
      </div>
    `, false);
    $('#unlock-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const pass = $('#up').value;
      const ok = await tryUnlock(pass);
      if (!ok) $('#unlock-error').textContent = 'Incorrect passphrase.';
    });
    $('#reset-link').addEventListener('click', () => {
      if (confirm('This permanently deletes all data on this device (it was never stored anywhere else). Continue?')) {
        Haven_DB.clearAll().then(() => location.reload());
      }
    });
  }

  async function tryUnlock(passphrase) {
    const auth = await Haven_DB.get('meta', 'auth');
    if (!auth) return false;
    try {
      const candidateKey = await Haven_Crypto.deriveKey(passphrase, auth.salt);
      const decoded = await Haven_Crypto.decrypt(candidateKey, auth.verifier);
      if (decoded.v !== 'haven-verify') return false;
      key = candidateKey;
      await loadEverything();
      unlocked = true;
      enterApp();
      return true;
    } catch (e) {
      return false;
    }
  }

  async function loadEverything() {
    State.accounts = await loadAllDecrypted('accounts');
    State.transactions = await loadAllDecrypted('transactions');
    State.categories = await loadAllDecrypted('categories');
    State.budgets = await loadAllDecrypted('budgets');
    State.goals = await loadAllDecrypted('goals');
    const maps = await loadAllDecrypted('merchantMap');
    State.merchantMap = (maps[0] && maps[0].map) || {};
    // meta also holds the unencrypted-wrapper 'auth' record (salt + opaque
    // verifier ciphertext) alongside the encrypted 'settings' record — fetch
    // settings directly rather than via the generic decrypt-all-rows path.
    const settingsRow = await Haven_DB.get('meta', 'settings');
    const s = settingsRow ? await Haven_Crypto.decrypt(key, settingsRow.payload) : null;
    State.settings = s ? { ...DEFAULT_SETTINGS, ...s } : { ...DEFAULT_SETTINGS };
    applyTheme();
  }

  function lockNow() {
    unlocked = false;
    key = null;
    State = { accounts: [], transactions: [], categories: [], budgets: [], goals: [], merchantMap: {}, settings: { ...DEFAULT_SETTINGS } };
    clearTimeout(inactivityTimer);
    showUnlock('Locked for your security. Enter your passphrase to continue.');
  }

  function resetInactivityTimer() {
    clearTimeout(inactivityTimer);
    if (!unlocked) return;
    const mins = State.settings.lockTimeoutMinutes;
    if (!mins || mins <= 0) return;
    inactivityTimer = setTimeout(lockNow, mins * 60 * 1000);
  }
  ['mousemove', 'keydown', 'touchstart', 'click', 'scroll'].forEach(evt =>
    document.addEventListener(evt, () => { if (unlocked) resetInactivityTimer(); }, { passive: true })
  );
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && unlocked) {
      // lock immediately when backgrounded if timeout is set to "instant" (0 means disabled, use -1 sentinel? keep simple: always start short timer)
      resetInactivityTimer();
    }
  });

  function brandMark() {
    return `<div class="lock-mark"><svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12 2L4 6v6c0 5 3.4 8.7 8 10 4.6-1.3 8-5 8-10V6l-8-4z" fill="white" fill-opacity="0.92"/><path d="M9.5 12.2l1.8 1.8 3.6-4" stroke="#2a78d6" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></div>`;
  }

  // ---------------------------------------------------------------- shell
  function enterApp() {
    document.body.innerHTML = `
      <div id="app">
        <header class="top-bar">
          <h1 id="page-title">Dashboard</h1>
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="offline-pill hidden" id="offline-pill">⚡ Offline</span>
            <button class="lock-btn" id="lock-btn" title="Lock now">🔒</button>
          </div>
        </header>
        <main class="screen" id="screen"></main>
        <button class="fab hidden" id="fab"><svg viewBox="0 0 24 24" fill="none"><path d="M12 5v14M5 12h14" stroke="white" stroke-width="2.4" stroke-linecap="round"/></svg></button>
        <nav class="bottom-nav">
          <button data-route="dashboard">${navIcon('home')}<span>Home</span></button>
          <button data-route="transactions">${navIcon('list')}<span>Activity</span></button>
          <button data-route="budgets">${navIcon('budget')}<span>Budgets</span></button>
          <button data-route="reports">${navIcon('chart')}<span>Reports</span></button>
          <button data-route="more">${navIcon('more')}<span>More</span></button>
        </nav>
      </div>
    `;
    $('#lock-btn').addEventListener('click', lockNow);
    $$('.bottom-nav button').forEach(b => b.addEventListener('click', () => navigate(b.dataset.route)));
    updateOfflinePill();
    resetInactivityTimer();
    navigate('dashboard');
  }

  function navIcon(name) {
    const icons = {
      home: '<path d="M4 11l8-7 8 7v9a1 1 0 01-1 1h-4v-6H9v6H5a1 1 0 01-1-1v-9z"/>',
      list: '<path d="M4 6h16M4 12h16M4 18h10"/>',
      budget: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
      chart: '<path d="M4 20V10M12 20V4M20 20v-7"/>',
      more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
    };
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
  }

  function navigate(r) {
    route = r;
    $$('.bottom-nav button').forEach(b => b.classList.toggle('active', b.dataset.route === r));
    const titles = { dashboard: 'Dashboard', transactions: 'Activity', budgets: 'Budgets', reports: 'Reports', more: 'More' };
    $('#page-title').textContent = titles[r] || 'Haven';
    const fab = $('#fab');
    fab.classList.remove('hidden');
    fab.onclick = () => {
      if (r === 'transactions') openTransactionSheet();
      else if (r === 'budgets') openBudgetSheet();
      else if (r === 'dashboard') openTransactionSheet();
      else fab.classList.add('hidden');
    };
    if (r === 'reports' || r === 'more') fab.classList.add('hidden');
    if (r === 'dashboard') renderDashboard();
    else if (r === 'transactions') renderTransactions();
    else if (r === 'budgets') renderBudgets();
    else if (r === 'reports') renderReports();
    else if (r === 'more') renderMore();
  }

  function render(html, wrapScreen = true) {
    if (wrapScreen && $('#screen')) $('#screen').innerHTML = html;
    else document.body.innerHTML = html;
  }

  // ---------------------------------------------------------------- computed helpers
  function netWorthAsOf(dateISO) {
    let total = 0;
    for (const a of State.accounts) {
      const bal = balanceAsOf(a, dateISO);
      total += accountTypeInfo(a.type).liability ? -bal : bal;
    }
    return total;
  }
  function balanceAsOf(account, dateISO) {
    const hist = (account.history || []).filter(h => h.date <= dateISO).sort((a, b) => a.date.localeCompare(b.date));
    if (hist.length === 0) return account.balance || 0;
    return hist[hist.length - 1].balance;
  }
  function currentNetWorth() { return netWorthAsOf(todayISO()); }

  function transactionsInMonth(mk) {
    return State.transactions.filter(t => t.date.slice(0, 7) === mk);
  }
  function monthIncome(mk) { return transactionsInMonth(mk).filter(t => t.amount > 0).reduce((s, t) => s + t.amount, 0); }
  function monthExpense(mk) { return -transactionsInMonth(mk).filter(t => t.amount < 0).reduce((s, t) => s + t.amount, 0); }

  function budgetFor(categoryId, mk) { return State.budgets.find(b => b.categoryId === categoryId && b.month === mk); }
  function spentFor(categoryId, mk) {
    return -transactionsInMonth(mk).filter(t => t.categoryId === categoryId && t.amount < 0).reduce((s, t) => s + t.amount, 0);
  }
  function rolloverBalance(categoryId, uptoMonth) {
    const records = State.budgets.filter(b => b.categoryId === categoryId && b.rollover).map(b => b.month).sort();
    if (records.length === 0) return 0;
    let carried = 0;
    let mk = records[0];
    while (mk < uptoMonth) {
      const b = budgetFor(categoryId, mk);
      const budgeted = (b ? b.amount : 0) + carried;
      const spent = spentFor(categoryId, mk);
      carried = b && b.rollover ? Math.max(-99999999, budgeted - spent) : 0;
      mk = shiftMonth(mk, 1);
    }
    return carried;
  }

  function detectRecurring() {
    const groups = {};
    for (const t of State.transactions) {
      if (t.amount >= 0) continue;
      const key = (t.merchant || '').trim().toLowerCase().replace(/\s+/g, ' ');
      if (!key) continue;
      (groups[key] = groups[key] || []).push(t);
    }
    const results = [];
    Object.entries(groups).forEach(([key, txs]) => {
      if (txs.length < 2) return;
      const sorted = txs.slice().sort((a, b) => a.date.localeCompare(b.date));
      const gaps = [];
      for (let i = 1; i < sorted.length; i++) {
        const d0 = new Date(sorted[i - 1].date), d1 = new Date(sorted[i].date);
        gaps.push(Math.round((d1 - d0) / 86400000));
      }
      const avgGap = gaps.reduce((s, g) => s + g, 0) / gaps.length;
      const amounts = sorted.map(t => Math.abs(t.amount));
      const avgAmt = amounts.reduce((s, a) => s + a, 0) / amounts.length;
      const amtVaries = amounts.some(a => Math.abs(a - avgAmt) / avgAmt > 0.15);
      let cadence = null;
      if (avgGap >= 26 && avgGap <= 34) cadence = 'Monthly';
      else if (avgGap >= 6 && avgGap <= 8) cadence = 'Weekly';
      else if (avgGap >= 350 && avgGap <= 380) cadence = 'Yearly';
      else if (avgGap >= 12 && avgGap <= 16) cadence = 'Biweekly';
      if (!cadence || amtVaries) return;
      const last = sorted[sorted.length - 1];
      const nextDate = new Date(last.date);
      nextDate.setDate(nextDate.getDate() + Math.round(avgGap));
      const monthlyEquivalent = cadence === 'Monthly' ? avgAmt : cadence === 'Weekly' ? avgAmt * 4.33 : cadence === 'Biweekly' ? avgAmt * 2.17 : avgAmt / 12;
      results.push({ merchant: last.merchant, cadence, avgAmt, nextDate: nextDate.toISOString().slice(0, 10), monthlyEquivalent, count: sorted.length, categoryId: last.categoryId });
    });
    return results.sort((a, b) => b.monthlyEquivalent - a.monthlyEquivalent);
  }

  // ---------------------------------------------------------------- Dashboard
  function renderDashboard() {
    const nw = currentNetWorth();
    const lastMonthNw = netWorthAsOf(shiftMonth(todayISO().slice(0, 7), -1) + '-01');
    const delta = nw - lastMonthNw;
    const mk = monthKey(new Date());
    const income = monthIncome(mk), expense = monthExpense(mk);
    const recent = State.transactions.slice().sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)).slice(0, 5);
    const budgetRows = State.categories
      .map(c => ({ c, budget: budgetFor(c.id, mk), spent: spentFor(c.id, mk) }))
      .filter(r => r.budget && r.budget.amount > 0)
      .map(r => ({ ...r, pct: r.spent / (r.budget.amount + rolloverBalance(r.c.id, mk)) }))
      .sort((a, b) => b.pct - a.pct)
      .slice(0, 3);
    const subs = detectRecurring();
    const upcoming = subs.filter(s => {
      const days = (new Date(s.nextDate) - new Date()) / 86400000;
      return days >= 0 && days <= 7;
    });

    render(`
      ${State.accounts.length === 0 ? emptyAccountsPrompt() : ''}
      <div class="card">
        <h3>Net Worth</h3>
        <div class="stat-row">
          <span class="stat-value tabular">${fmtMoney(nw)}</span>
          <span class="stat-delta tabular ${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '▲' : '▼'} ${fmtMoney(Math.abs(delta))} this month</span>
        </div>
      </div>
      <div class="grid-2">
        <div class="card">
          <h3>Income (${monthLabel(mk)})</h3>
          <div class="stat-value small tabular" style="color:var(--success-text)">${fmtMoney(income)}</div>
        </div>
        <div class="card">
          <h3>Expenses (${monthLabel(mk)})</h3>
          <div class="stat-value small tabular">${fmtMoney(expense)}</div>
        </div>
      </div>
      ${upcoming.length ? `<div class="card"><h3>Renewing soon</h3>${upcoming.map(s => `
        <div class="list-row"><div class="icon-badge" style="background:var(--series-4)">🔁</div>
          <div class="meta"><div class="title">${escapeHtml(s.merchant)}</div><div class="sub">${s.cadence} · ${fmtDate(s.nextDate)}</div></div>
          <div class="amount tabular">${fmtMoney(s.avgAmt)}</div></div>`).join('')}</div>` : ''}
      <div class="section-title"><h2>Budget check-in</h2><button class="link" data-nav="budgets">See all</button></div>
      <div class="card">
        ${budgetRows.length === 0 ? `<div class="empty-state"><div class="glyph">🎯</div>Set up a budget to see progress here.</div>` :
          budgetRows.map(r => budgetItemHtml(r.c, r.budget.amount + rolloverBalance(r.c.id, mk), r.spent)).join('')}
      </div>
      <div class="section-title"><h2>Recent activity</h2><button class="link" data-nav="transactions">See all</button></div>
      <div class="card">
        ${recent.length === 0 ? `<div class="empty-state"><div class="glyph">🧾</div>No transactions yet.</div>` :
          recent.map(t => transactionRowHtml(t)).join('')}
      </div>
    `);
    $$('[data-nav]').forEach(b => b.addEventListener('click', () => navigate(b.dataset.nav)));
    bindTransactionRowClicks();
  }

  function emptyAccountsPrompt() {
    return `<div class="card" style="text-align:center;">
      <h3 style="text-transform:none;color:var(--text-primary);font-size:15px;">Let's get set up</h3>
      <p class="hint-text" style="margin:6px 0 14px;">Add an account to start tracking your net worth and spending.</p>
      <button class="btn block" id="empty-add-account">+ Add your first account</button>
    </div>`;
  }

  function budgetItemHtml(cat, budgetAmt, spent) {
    const pct = budgetAmt > 0 ? Math.min(1.3, spent / budgetAmt) : 0;
    const over = spent > budgetAmt;
    const color = over ? Haven_Charts.cssVar('--critical') : pct > 0.85 ? Haven_Charts.cssVar('--warning') : Haven_Charts.cssVar('--good');
    return `<div class="budget-item">
      <div class="row"><span class="cat-name">${cat.icon} ${escapeHtml(cat.name)}</span><span class="amounts ${over ? 'over' : ''}">${fmtMoney(spent)} / ${fmtMoney(budgetAmt)}</span></div>
      <div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, pct * 100)}%;background:${color}"></div></div>
    </div>`;
  }

  function transactionRowHtml(t) {
    const cat = catById(t.categoryId);
    const acc = accById(t.accountId);
    const positive = t.amount > 0;
    return `<div class="list-row tx-row" data-id="${t.id}">
      <div class="icon-badge" style="background:${cat ? categoryColor(cat) : 'var(--text-muted)'}">${cat ? cat.icon : '❔'}</div>
      <div class="meta"><div class="title">${escapeHtml(t.merchant || '(no description)')}</div><div class="sub">${fmtDate(t.date)} · ${acc ? escapeHtml(acc.name) : ''}</div></div>
      <div class="amount tabular ${positive ? 'positive' : 'negative'}">${positive ? '+' : ''}${fmtMoney(t.amount)}</div>
    </div>`;
  }

  function categoryColor(cat) {
    const idx = State.categories.findIndex(c => c.id === cat.id);
    return Haven_Charts.cssVar(Haven_Charts.SERIES[idx % Haven_Charts.SERIES.length]);
  }

  function bindTransactionRowClicks() {
    $$('.tx-row').forEach(row => row.addEventListener('click', () => openTransactionSheet(row.dataset.id)));
    const eaa = $('#empty-add-account');
    if (eaa) eaa.addEventListener('click', openAccountSheet);
  }

  // ---------------------------------------------------------------- Transactions screen
  let txFilter = { search: '', accountId: 'all', type: 'all' };
  function renderTransactions() {
    const mk = txMonthCursor;
    let list = transactionsInMonth(mk);
    if (txFilter.accountId !== 'all') list = list.filter(t => t.accountId === txFilter.accountId);
    if (txFilter.type === 'income') list = list.filter(t => t.amount > 0);
    if (txFilter.type === 'expense') list = list.filter(t => t.amount < 0);
    if (txFilter.search) {
      const q = txFilter.search.toLowerCase();
      list = list.filter(t => (t.merchant || '').toLowerCase().includes(q) || (t.notes || '').toLowerCase().includes(q));
    }
    list = list.slice().sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    const groups = {};
    list.forEach(t => { (groups[t.date] = groups[t.date] || []).push(t); });
    const dates = Object.keys(groups).sort().reverse();

    render(`
      <div class="card" style="padding:12px 14px;">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <button class="btn secondary small" id="tx-prev">‹</button>
          <b>${monthLabel(mk)}</b>
          <button class="btn secondary small" id="tx-next">›</button>
        </div>
      </div>
      <input class="field" id="tx-search" placeholder="Search transactions" value="${escapeHtml(txFilter.search)}" style="margin-bottom:10px;">
      <div class="chip-row" style="margin-bottom:6px;">
        <button class="chip ${txFilter.type === 'all' ? 'selected' : ''}" data-type="all">All</button>
        <button class="chip ${txFilter.type === 'income' ? 'selected' : ''}" data-type="income">Income</button>
        <button class="chip ${txFilter.type === 'expense' ? 'selected' : ''}" data-type="expense">Expenses</button>
      </div>
      <div class="chip-row" style="margin-bottom:14px;">
        <button class="chip ${txFilter.accountId === 'all' ? 'selected' : ''}" data-acc="all">All accounts</button>
        ${State.accounts.map(a => `<button class="chip ${txFilter.accountId === a.id ? 'selected' : ''}" data-acc="${a.id}">${escapeHtml(a.name)}</button>`).join('')}
      </div>
      <button class="btn secondary block" id="import-csv-btn" style="margin-bottom:14px;">⬆ Import CSV / bank export</button>
      ${dates.length === 0 ? `<div class="card"><div class="empty-state"><div class="glyph">🧾</div>No transactions this month.</div></div>` :
        dates.map(d => `<div class="section-title" style="margin-top:16px;"><h2>${new Date(d + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</h2></div><div class="card">${groups[d].map(transactionRowHtml).join('')}</div>`).join('')}
    `);
    $('#tx-prev').addEventListener('click', () => { txMonthCursor = shiftMonth(txMonthCursor, -1); renderTransactions(); });
    $('#tx-next').addEventListener('click', () => { txMonthCursor = shiftMonth(txMonthCursor, 1); renderTransactions(); });
    $('#tx-search').addEventListener('input', (e) => { txFilter.search = e.target.value; renderTransactions(); $('#tx-search').focus(); $('#tx-search').setSelectionRange(e.target.value.length, e.target.value.length); });
    $$('[data-type]').forEach(b => b.addEventListener('click', () => { txFilter.type = b.dataset.type; renderTransactions(); }));
    $$('[data-acc]').forEach(b => b.addEventListener('click', () => { txFilter.accountId = b.dataset.acc; renderTransactions(); }));
    $('#import-csv-btn').addEventListener('click', openImportSheet);
    bindTransactionRowClicks();
  }

  // ---------------------------------------------------------------- Transaction sheet (add/edit)
  function openTransactionSheet(id) {
    if (State.accounts.length === 0) { toast('Add an account first'); openAccountSheet(); return; }
    const existing = id ? State.transactions.find(t => t.id === id) : null;
    const isExpense = existing ? existing.amount < 0 : true;
    const grouped = groupCategories();
    openSheet(`
      <div class="sheet-header"><h2>${existing ? 'Edit transaction' : 'Add transaction'}</h2><button class="close" data-close>✕</button></div>
      <div class="chip-row" style="margin-bottom:14px;">
        <button type="button" class="chip ${isExpense ? 'selected' : ''}" id="type-expense">Expense</button>
        <button type="button" class="chip ${!isExpense ? 'selected' : ''}" id="type-income">Income</button>
      </div>
      <form id="tx-form">
        <div class="form-group"><label>Amount</label><input class="field" type="number" step="0.01" min="0" id="f-amount" required value="${existing ? Math.abs(existing.amount) : ''}"></div>
        <div class="form-group"><label>Merchant / description</label><input class="field" id="f-merchant" required value="${existing ? escapeHtml(existing.merchant) : ''}" placeholder="e.g. Trader Joe's"></div>
        <div class="form-row">
          <div class="form-group"><label>Date</label><input class="field" type="date" id="f-date" value="${existing ? existing.date : todayISO()}" required></div>
          <div class="form-group"><label>Account</label><select class="field" id="f-account">${State.accounts.map(a => `<option value="${a.id}" ${existing && existing.accountId === a.id ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}</select></div>
        </div>
        <div class="form-group"><label>Category</label><select class="field" id="f-category">${Object.entries(grouped).map(([g, cats]) => `<optgroup label="${g}">${cats.map(c => `<option value="${c.id}" ${existing && existing.categoryId === c.id ? 'selected' : ''}>${c.icon} ${escapeHtml(c.name)}</option>`).join('')}</optgroup>`).join('')}</select></div>
        <div class="form-group"><label>Notes (optional)</label><input class="field" id="f-notes" value="${existing ? escapeHtml(existing.notes || '') : ''}"></div>
        <div class="sheet-actions">
          ${existing ? '<button type="button" class="btn danger" id="tx-delete">Delete</button>' : ''}
          <button type="submit" class="btn block">${existing ? 'Save changes' : 'Add transaction'}</button>
        </div>
      </form>
    `);
    let expenseMode = isExpense;
    $('#type-expense').addEventListener('click', () => { expenseMode = true; $('#type-expense').classList.add('selected'); $('#type-income').classList.remove('selected'); });
    $('#type-income').addEventListener('click', () => { expenseMode = false; $('#type-income').classList.add('selected'); $('#type-expense').classList.remove('selected'); });
    if (existing) $('#tx-delete').addEventListener('click', async () => {
      if (confirm('Delete this transaction?')) { await deleteTransaction(existing.id); closeSheet(); refreshCurrentRoute(); toast('Deleted'); }
    });
    $('#tx-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const amt = parseFloat($('#f-amount').value);
      const merchant = $('#f-merchant').value.trim();
      const categoryId = $('#f-category').value;
      const tx = {
        id: existing ? existing.id : Haven_Crypto.uuid(),
        accountId: $('#f-account').value,
        date: $('#f-date').value,
        amount: expenseMode ? -Math.abs(amt) : Math.abs(amt),
        merchant,
        categoryId,
        notes: $('#f-notes').value.trim(),
      };
      await saveTransaction(tx);
      if (merchant) {
        const key = merchant.toLowerCase().trim();
        if (State.merchantMap[key] !== categoryId) { State.merchantMap[key] = categoryId; await saveMerchantMap(); }
      }
      closeSheet();
      refreshCurrentRoute();
      toast(existing ? 'Transaction updated' : 'Transaction added');
    });
  }

  function groupCategories() {
    const out = {};
    State.categories.forEach(c => { (out[c.group] = out[c.group] || []).push(c); });
    return out;
  }

  function refreshCurrentRoute() { navigate(route); }

  // ---------------------------------------------------------------- CSV Import
  function openImportSheet() {
    if (State.accounts.length === 0) { toast('Add an account first'); openAccountSheet(); return; }
    openSheet(`
      <div class="sheet-header"><h2>Import transactions</h2><button class="close" data-close>✕</button></div>
      <p class="hint-text" style="margin-bottom:12px;">Paste CSV text exported from your bank, or choose a .csv file. Haven auto-detects Date / Description / Amount columns. Nothing leaves this device.</p>
      <div class="form-group"><label>Account to import into</label><select class="field" id="imp-account">${State.accounts.map(a => `<option value="${a.id}">${escapeHtml(a.name)}</option>`).join('')}</select></div>
      <div class="form-group"><label>CSV file</label><input class="field" type="file" id="imp-file" accept=".csv,text/csv"></div>
      <div class="form-group"><label>...or paste CSV text</label><textarea class="field" id="imp-text" rows="6" placeholder="Date,Description,Amount
2026-07-01,Trader Joe's,-54.20"></textarea></div>
      <div id="imp-preview"></div>
      <div class="sheet-actions"><button class="btn block" id="imp-parse">Preview import</button></div>
    `);
    $('#imp-file').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (f) $('#imp-text').value = await f.text();
    });
    $('#imp-parse').addEventListener('click', () => {
      const rows = parseCSV($('#imp-text').value);
      const preview = $('#imp-preview');
      if (rows.length === 0) { preview.innerHTML = `<p class="error-text">Couldn't find any rows — check the format.</p>`; return; }
      preview.innerHTML = `<div class="card"><p style="margin-bottom:8px;">${rows.length} transaction${rows.length === 1 ? '' : 's'} found:</p>` +
        rows.slice(0, 6).map(r => `<div class="list-row"><div class="meta"><div class="title">${escapeHtml(r.merchant)}</div><div class="sub">${r.date}</div></div><div class="amount tabular">${fmtMoney(r.amount)}</div></div>`).join('') +
        (rows.length > 6 ? `<p class="hint-text">+ ${rows.length - 6} more</p>` : '') +
        `<button class="btn block" id="imp-confirm" style="margin-top:12px;">Import ${rows.length} transactions</button></div>`;
      $('#imp-confirm').addEventListener('click', async () => {
        const accountId = $('#imp-account').value;
        for (const r of rows) {
          const catId = State.merchantMap[r.merchant.toLowerCase().trim()] || guessCategory(r.merchant) || State.categories.find(c => c.name === 'Other').id;
          await saveTransaction({ id: Haven_Crypto.uuid(), accountId, date: r.date, amount: r.amount, merchant: r.merchant, categoryId: catId, notes: '' });
        }
        closeSheet();
        refreshCurrentRoute();
        toast(`Imported ${rows.length} transactions`);
      });
    });
  }

  function guessCategory(merchant) {
    const m = merchant.toLowerCase();
    const rules = [
      [/grocery|market|trader joe|whole foods|kroger|safeway|aldi/, 'Groceries'],
      [/restaurant|cafe|coffee|starbucks|mcdonald|chipotle|doordash|uber eats|grubhub/, 'Dining Out'],
      [/uber|lyft|shell|chevron|exxon|gas station|transit|parking/, 'Transport'],
      [/amazon|target|walmart|best buy|shop/, 'Shopping'],
      [/netflix|spotify|hulu|disney|subscription|apple.com\/bill/, 'Subscriptions'],
      [/gym|fitness|pharmacy|clinic|doctor|cvs|walgreens/, 'Health & Fitness'],
      [/rent|mortgage/, 'Rent & Mortgage'],
      [/electric|water bill|internet|comcast|utility/, 'Utilities'],
      [/payroll|salary|paycheck/, 'Salary'],
      [/insurance/, 'Insurance'],
    ];
    for (const [re, name] of rules) if (re.test(m)) { const c = State.categories.find(c => c.name === name); if (c) return c.id; }
    return null;
  }

  function parseCSV(text) {
    const lines = text.trim().split(/\r?\n/).filter(l => l.trim().length);
    if (lines.length < 2) return [];
    const splitLine = (line) => {
      const out = []; let cur = ''; let inQ = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '"') { inQ = !inQ; continue; }
        if (c === ',' && !inQ) { out.push(cur); cur = ''; continue; }
        cur += c;
      }
      out.push(cur);
      return out.map(s => s.trim());
    };
    const header = splitLine(lines[0]).map(h => h.toLowerCase());
    const dateIdx = header.findIndex(h => /date/.test(h));
    const descIdx = header.findIndex(h => /desc|merchant|name|payee/.test(h));
    const amtIdx = header.findIndex(h => /amount|amt/.test(h));
    const debitIdx = header.findIndex(h => /debit|withdrawal/.test(h));
    const creditIdx = header.findIndex(h => /credit|deposit/.test(h));
    if (dateIdx === -1 || (amtIdx === -1 && debitIdx === -1 && creditIdx === -1)) return [];
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const cells = splitLine(lines[i]);
      if (cells.length < 2) continue;
      const rawDate = cells[dateIdx];
      const date = normalizeDate(rawDate);
      if (!date) continue;
      let amount = 0;
      if (amtIdx !== -1) amount = parseFloat((cells[amtIdx] || '0').replace(/[^0-9.\-]/g, '')) || 0;
      else {
        const debit = parseFloat((cells[debitIdx] || '0').replace(/[^0-9.\-]/g, '')) || 0;
        const credit = parseFloat((cells[creditIdx] || '0').replace(/[^0-9.\-]/g, '')) || 0;
        amount = credit - debit;
      }
      const merchant = descIdx !== -1 ? cells[descIdx] : 'Imported transaction';
      rows.push({ date, amount, merchant });
    }
    return rows;
  }

  function normalizeDate(s) {
    if (!s) return null;
    s = s.trim();
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
    if (m) { let y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`; }
    const d = new Date(s);
    if (!isNaN(d)) return d.toISOString().slice(0, 10);
    return null;
  }

  // ---------------------------------------------------------------- Budgets screen
  function renderBudgets() {
    const mk = budgetMonthCursor;
    const groups = groupCategories();
    const totalBudgeted = State.categories.reduce((s, c) => { const b = budgetFor(c.id, mk); return s + (b ? b.amount + rolloverBalance(c.id, mk) : 0); }, 0);
    const totalSpent = State.categories.reduce((s, c) => s + spentFor(c.id, mk), 0);
    render(`
      <div class="card" style="padding:12px 14px;">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <button class="btn secondary small" id="bud-prev">‹</button>
          <b>${monthLabel(mk)}</b>
          <button class="btn secondary small" id="bud-next">›</button>
        </div>
      </div>
      <div class="card">
        <h3>Total budgeted</h3>
        <div class="stat-row"><span class="stat-value tabular">${fmtMoney(totalSpent)}</span><span class="hint-text">of ${fmtMoney(totalBudgeted)}</span></div>
        <div class="progress-track"><div class="progress-fill" style="width:${totalBudgeted > 0 ? Math.min(100, totalSpent / totalBudgeted * 100) : 0}%;background:${totalSpent > totalBudgeted ? 'var(--critical)' : 'var(--good)'}"></div></div>
      </div>
      ${Object.entries(groups).filter(([g]) => g !== 'Income').map(([g, cats]) => `
        <div class="section-title"><h2>${g}</h2></div>
        <div class="card">${cats.map(c => {
          const b = budgetFor(c.id, mk);
          const spent = spentFor(c.id, mk);
          const roll = rolloverBalance(c.id, mk);
          return `<div class="budget-row-clickable" data-cat="${c.id}">${budgetItemHtml(c, (b ? b.amount : 0) + roll, spent)}</div>`;
        }).join('')}</div>
      `).join('')}
    `);
    $('#bud-prev').addEventListener('click', () => { budgetMonthCursor = shiftMonth(budgetMonthCursor, -1); renderBudgets(); });
    $('#bud-next').addEventListener('click', () => { budgetMonthCursor = shiftMonth(budgetMonthCursor, 1); renderBudgets(); });
    $$('.budget-row-clickable').forEach(el => el.addEventListener('click', () => openBudgetSheet(el.dataset.cat)));
  }

  function openBudgetSheet(categoryId) {
    const mk = budgetMonthCursor;
    const cats = State.categories.filter(c => c.group !== 'Income');
    const existing = categoryId ? budgetFor(categoryId, mk) : null;
    openSheet(`
      <div class="sheet-header"><h2>Set budget</h2><button class="close" data-close>✕</button></div>
      <form id="budget-form">
        <div class="form-group"><label>Category</label><select class="field" id="b-category" ${categoryId ? 'disabled' : ''}>${cats.map(c => `<option value="${c.id}" ${categoryId === c.id ? 'selected' : ''}>${c.icon} ${escapeHtml(c.name)}</option>`).join('')}</select></div>
        <div class="form-group"><label>Monthly amount</label><input class="field" type="number" step="0.01" min="0" id="b-amount" value="${existing ? existing.amount : ''}" required></div>
        <div class="settings-row" style="padding:8px 0;">
          <div><div class="label">Roll over unused amount</div><div class="desc">Leftover budget carries into next month</div></div>
          <button type="button" class="switch ${existing && existing.rollover ? 'on' : ''}" id="b-rollover"></button>
        </div>
        <p class="hint-text" style="margin:8px 0 4px;">Applies to ${monthLabel(mk)}.</p>
        <div class="sheet-actions"><button type="submit" class="btn block">Save budget</button></div>
      </form>
    `);
    let rollover = !!(existing && existing.rollover);
    $('#b-rollover').addEventListener('click', () => { rollover = !rollover; $('#b-rollover').classList.toggle('on', rollover); });
    $('#budget-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const catId = categoryId || $('#b-category').value;
      const amount = parseFloat($('#b-amount').value) || 0;
      const rec = existing || { id: Haven_Crypto.uuid(), categoryId: catId, month: mk };
      rec.amount = amount; rec.rollover = rollover;
      await saveBudget(rec);
      closeSheet(); refreshCurrentRoute(); toast('Budget saved');
    });
  }

  // ---------------------------------------------------------------- Reports screen
  function renderReports() {
    const mk = monthKey(new Date());
    const spendByCat = State.categories
      .filter(c => c.group !== 'Income')
      .map(c => ({ label: `${c.icon} ${c.name}`, value: spentFor(c.id, mk) }))
      .filter(r => r.value > 0)
      .sort((a, b) => b.value - a.value);

    const months = [];
    for (let i = 5; i >= 0; i--) {
      const mkk = shiftMonth(mk, -i);
      months.push({ label: shortMonthLabel(mkk), income: monthIncome(mkk), expense: monthExpense(mkk), key: mkk });
    }
    const nwPoints = months.map(m => ({ label: m.label, value: netWorthAsOf(m.key + '-28') }));
    nwPoints.push({ label: 'Now', value: currentNetWorth() });

    render(`
      <div class="card">
        <h3>Spending by category — ${monthLabel(mk)}</h3>
        <div class="chart-wrap"><canvas id="chart-donut" style="width:100%;height:220px;"></canvas></div>
        <div class="chart-legend" id="legend-donut"></div>
      </div>
      <div class="card">
        <h3>Income vs. expenses — last 6 months</h3>
        <div class="chart-wrap"><canvas id="chart-bar" style="width:100%;height:200px;"></canvas></div>
        <div class="chart-legend" id="legend-bar"></div>
      </div>
      <div class="card">
        <h3>Net worth trend</h3>
        <div class="chart-wrap"><canvas id="chart-line" style="width:100%;height:200px;"></canvas></div>
      </div>
      <div class="section-title"><h2>Recurring & subscriptions</h2></div>
      <div class="card">${renderSubscriptionsList()}</div>
    `);

    const totalSpend = spendByCat.reduce((s, r) => s + r.value, 0);
    Haven_Charts.donut($('#chart-donut'), $('#legend-donut'), spendByCat, {
      centerLabel: fmtMoney(totalSpend, { compact: true }), centerSub: 'spent', formatValue: v => fmtMoney(v)
    });
    Haven_Charts.barTrend($('#chart-bar'), $('#legend-bar'), months, { formatValue: v => fmtMoney(v), formatAxis: v => fmtMoney(v, { compact: true }) });
    Haven_Charts.lineTrend($('#chart-line'), nwPoints, { formatValue: v => fmtMoney(v), formatAxis: v => fmtMoney(v, { compact: true }) });
  }

  function renderSubscriptionsList() {
    const subs = detectRecurring();
    if (subs.length === 0) return `<div class="empty-state"><div class="glyph">🔁</div>Haven will automatically spot recurring charges once you have a couple months of transactions.</div>`;
    const total = subs.reduce((s, x) => s + x.monthlyEquivalent, 0);
    return `<p class="hint-text" style="margin-bottom:10px;">~${fmtMoney(total)}/month across ${subs.length} recurring charge${subs.length === 1 ? '' : 's'}</p>` +
      subs.map(s => `<div class="list-row"><div class="icon-badge" style="background:var(--series-4)">🔁</div>
        <div class="meta"><div class="title">${escapeHtml(s.merchant)}</div><div class="sub">${s.cadence} · next ~${fmtDate(s.nextDate)}</div></div>
        <div class="amount tabular">${fmtMoney(s.avgAmt)}</div></div>`).join('');
  }

  // ---------------------------------------------------------------- More / Accounts / Goals / Settings
  function renderMore() {
    render(`
      <div class="section-title"><h2>Manage</h2></div>
      <div class="card" style="padding:0;">
        ${moreRow('🏦', 'Accounts', `${State.accounts.length} account${State.accounts.length === 1 ? '' : 's'}`, 'accounts')}
        ${moreRow('🎯', 'Goals', `${State.goals.length} goal${State.goals.length === 1 ? '' : 's'}`, 'goals')}
        ${moreRow('🏷️', 'Categories', `${State.categories.length} categories`, 'categories')}
      </div>
      <div class="section-title"><h2>App</h2></div>
      <div class="card" style="padding:0;">
        ${moreRow('⚙️', 'Settings & security', 'Passphrase, backup, auto-lock', 'settings')}
        ${moreRow('📲', 'Install Haven', 'Add to your home screen', 'install')}
      </div>
    `);
    $$('.more-row').forEach(el => el.addEventListener('click', () => {
      const target = el.dataset.target;
      if (target === 'accounts') renderAccountsScreen();
      else if (target === 'goals') renderGoalsScreen();
      else if (target === 'categories') renderCategoriesScreen();
      else if (target === 'settings') renderSettingsScreen();
      else if (target === 'install') renderInstallScreen();
    }));
  }
  function moreRow(icon, title, sub, target) {
    return `<div class="list-row more-row" data-target="${target}" style="padding:14px 18px;cursor:pointer;">
      <div class="icon-badge" style="background:var(--series-1)">${icon}</div>
      <div class="meta"><div class="title">${title}</div><div class="sub">${sub}</div></div>
      <button class="chev">›</button></div>`;
  }

  function renderAccountsScreen() {
    const assets = State.accounts.filter(a => !accountTypeInfo(a.type).liability);
    const liabilities = State.accounts.filter(a => accountTypeInfo(a.type).liability);
    render(`
      <button class="btn secondary small" id="back-more">‹ More</button>
      <div class="section-title"><h2>Assets</h2></div>
      <div class="card">${assets.length ? assets.map(accountRowHtml).join('') : `<div class="empty-state">No asset accounts yet.</div>`}</div>
      <div class="section-title"><h2>Liabilities</h2></div>
      <div class="card">${liabilities.length ? liabilities.map(accountRowHtml).join('') : `<div class="empty-state">No liability accounts yet.</div>`}</div>
      <button class="btn block" id="add-account-btn" style="margin-top:6px;">+ Add account</button>
    `);
    $('#back-more').addEventListener('click', renderMore);
    $('#add-account-btn').addEventListener('click', () => openAccountSheet());
    $$('.acc-row').forEach(el => el.addEventListener('click', () => openAccountSheet(el.dataset.id)));
  }
  function accountRowHtml(a) {
    const t = accountTypeInfo(a.type);
    return `<div class="list-row acc-row" data-id="${a.id}">
      <div class="icon-badge" style="background:${t.liability ? 'var(--series-8)' : 'var(--series-3)'}">${accountIcon(a.type)}</div>
      <div class="meta"><div class="title">${escapeHtml(a.name)}</div><div class="sub">${t.label}</div></div>
      <div class="amount tabular">${fmtMoney(t.liability ? -a.balance : a.balance)}</div></div>`;
  }
  function accountIcon(type) {
    return { checking: '🏦', savings: '🐖', investment: '📈', property: '🏡', credit: '💳', loan: '📄' }[type] || '🏦';
  }

  function openAccountSheet(id) {
    const existing = id ? accById(id) : null;
    openSheet(`
      <div class="sheet-header"><h2>${existing ? 'Edit account' : 'Add account'}</h2><button class="close" data-close>✕</button></div>
      <form id="acc-form">
        <div class="form-group"><label>Account name</label><input class="field" id="a-name" required value="${existing ? escapeHtml(existing.name) : ''}" placeholder="e.g. Chase Checking"></div>
        <div class="form-group"><label>Type</label><select class="field" id="a-type">${ACCOUNT_TYPES.map(t => `<option value="${t.id}" ${existing && existing.type === t.id ? 'selected' : ''}>${t.label}</option>`).join('')}</select></div>
        <div class="form-group"><label>Current balance</label><input class="field" type="number" step="0.01" id="a-balance" required value="${existing ? existing.balance : ''}"></div>
        <p class="hint-text" style="margin-bottom:10px;">For credit cards and loans, enter the amount owed as a positive number.</p>
        <div class="sheet-actions">
          ${existing ? '<button type="button" class="btn danger" id="acc-delete">Delete</button>' : ''}
          <button type="submit" class="btn block">${existing ? 'Save' : 'Add account'}</button>
        </div>
      </form>
    `);
    if (existing) $('#acc-delete').addEventListener('click', async () => {
      if (confirm('Delete this account? Its transactions will remain but become unlinked.')) { await deleteAccount(existing.id); closeSheet(); renderAccountsScreen(); toast('Account deleted'); }
    });
    $('#acc-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const newBalance = parseFloat($('#a-balance').value);
      const acc = existing ? { ...existing } : { id: Haven_Crypto.uuid(), history: [] };
      acc.name = $('#a-name').value.trim();
      acc.type = $('#a-type').value;
      if (!existing || existing.balance !== newBalance) {
        acc.history = (acc.history || []).filter(h => h.date !== todayISO());
        acc.history.push({ date: todayISO(), balance: newBalance });
      }
      acc.balance = newBalance;
      await saveAccount(acc);
      closeSheet();
      if (route === 'more') renderAccountsScreen(); else refreshCurrentRoute();
      toast(existing ? 'Account updated' : 'Account added');
    });
  }

  function renderGoalsScreen() {
    render(`
      <button class="btn secondary small" id="back-more">‹ More</button>
      <div class="section-title"><h2>Savings goals</h2></div>
      ${State.goals.length === 0 ? `<div class="card"><div class="empty-state"><div class="glyph">🎯</div>No goals yet — add one to start tracking progress.</div></div>` :
        State.goals.map(g => goalCardHtml(g)).join('')}
      <button class="btn block" id="add-goal-btn" style="margin-top:6px;">+ Add goal</button>
    `);
    $('#back-more').addEventListener('click', renderMore);
    $('#add-goal-btn').addEventListener('click', () => openGoalSheet());
    $$('.goal-card').forEach(el => el.addEventListener('click', () => openGoalSheet(el.dataset.id)));
  }
  function goalCardHtml(g) {
    const current = g.linkedAccountId ? (accById(g.linkedAccountId) ? accById(g.linkedAccountId).balance : 0) : g.current;
    const pct = g.target > 0 ? Math.min(1, current / g.target) : 0;
    return `<div class="card goal-card" data-id="${g.id}">
      <h3 style="text-transform:none;color:var(--text-primary);font-size:15px;">🎯 ${escapeHtml(g.name)}</h3>
      <div class="stat-row"><span class="stat-value small tabular">${fmtMoney(current)}</span><span class="hint-text">of ${fmtMoney(g.target)}</span></div>
      <div class="progress-track"><div class="progress-fill" style="width:${pct * 100}%;background:var(--series-6)"></div></div>
      ${g.targetDate ? `<p class="hint-text" style="margin-top:8px;">Target: ${new Date(g.targetDate + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</p>` : ''}
    </div>`;
  }
  function openGoalSheet(id) {
    const existing = id ? State.goals.find(g => g.id === id) : null;
    openSheet(`
      <div class="sheet-header"><h2>${existing ? 'Edit goal' : 'New goal'}</h2><button class="close" data-close>✕</button></div>
      <form id="goal-form">
        <div class="form-group"><label>Goal name</label><input class="field" id="g-name" required value="${existing ? escapeHtml(existing.name) : ''}" placeholder="e.g. Emergency fund"></div>
        <div class="form-group"><label>Target amount</label><input class="field" type="number" step="0.01" id="g-target" required value="${existing ? existing.target : ''}"></div>
        <div class="form-group"><label>Link to an account (optional)</label><select class="field" id="g-account"><option value="">— Track manually —</option>${State.accounts.map(a => `<option value="${a.id}" ${existing && existing.linkedAccountId === a.id ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}</select></div>
        <div class="form-group" id="manual-current-wrap" style="${existing && existing.linkedAccountId ? 'display:none;' : ''}"><label>Current progress</label><input class="field" type="number" step="0.01" id="g-current" value="${existing ? existing.current || 0 : 0}"></div>
        <div class="form-group"><label>Target date (optional)</label><input class="field" type="date" id="g-date" value="${existing && existing.targetDate ? existing.targetDate : ''}"></div>
        <div class="sheet-actions">
          ${existing ? '<button type="button" class="btn danger" id="goal-delete">Delete</button>' : ''}
          <button type="submit" class="btn block">Save goal</button>
        </div>
      </form>
    `);
    $('#g-account').addEventListener('change', (e) => { $('#manual-current-wrap').style.display = e.target.value ? 'none' : 'block'; });
    if (existing) $('#goal-delete').addEventListener('click', async () => { if (confirm('Delete this goal?')) { await deleteGoal(existing.id); closeSheet(); renderGoalsScreen(); } });
    $('#goal-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const g = existing || { id: Haven_Crypto.uuid() };
      g.name = $('#g-name').value.trim();
      g.target = parseFloat($('#g-target').value) || 0;
      g.linkedAccountId = $('#g-account').value || null;
      g.current = parseFloat($('#g-current').value) || 0;
      g.targetDate = $('#g-date').value || null;
      await saveGoal(g);
      closeSheet(); renderGoalsScreen(); toast('Goal saved');
    });
  }

  function renderCategoriesScreen() {
    const groups = groupCategories();
    render(`
      <button class="btn secondary small" id="back-more">‹ More</button>
      <div class="section-title"><h2>Categories</h2></div>
      ${Object.entries(groups).map(([g, cats]) => `<div class="card"><h3>${g}</h3>${cats.map(c => `<div class="list-row"><div class="icon-badge" style="background:${categoryColor(c)}">${c.icon}</div><div class="meta"><div class="title">${escapeHtml(c.name)}</div></div></div>`).join('')}</div>`).join('')}
      <div class="card"><form id="new-cat-form" class="form-row" style="align-items:flex-end;">
        <div class="form-group" style="flex:2;"><label>New category</label><input class="field" id="nc-name" placeholder="Name" required></div>
        <div class="form-group" style="flex:1;"><label>Group</label><input class="field" id="nc-group" placeholder="Group" required></div>
        <button class="btn small" type="submit" style="margin-bottom:12px;">Add</button>
      </form></div>
    `);
    $('#back-more').addEventListener('click', renderMore);
    $('#new-cat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      await saveCategory({ id: Haven_Crypto.uuid(), name: $('#nc-name').value.trim(), group: $('#nc-group').value.trim(), icon: '🏷️' });
      renderCategoriesScreen(); toast('Category added');
    });
  }

  // ---------------------------------------------------------------- Settings
  function renderSettingsScreen() {
    const iterations = Haven_Crypto.SECURITY_PARAMS.PBKDF2_ITERATIONS.toLocaleString();
    render(`
      <button class="btn secondary small" id="back-more">‹ More</button>
      <div class="section-title"><h2>Security</h2></div>
      <div class="card">
        <div class="settings-row"><div><div class="label">Encryption</div><div class="desc">AES-256-GCM, key derived with PBKDF2 (${iterations} iterations)</div></div><span class="badge good">Active</span></div>
        <div class="settings-row"><div><div class="label">Auto-lock after inactivity</div></div>
          <select class="field" id="s-locktime" style="width:120px;padding:8px;">
            ${[1, 5, 15, 30, 0].map(v => `<option value="${v}" ${State.settings.lockTimeoutMinutes === v ? 'selected' : ''}>${v === 0 ? 'Never' : v + ' min'}</option>`).join('')}
          </select>
        </div>
        <div class="settings-row"><div><div class="label">Change passphrase</div></div><button class="btn secondary small" id="change-pass-btn">Change</button></div>
        <div class="settings-row"><div><div class="label">Lock now</div></div><button class="btn secondary small" id="lock-now-btn">Lock</button></div>
      </div>
      <div class="section-title"><h2>Sync between devices</h2></div>
      <div class="card">
        <p class="hint-text" style="margin-bottom:12px;">Show a sync code on this device and scan it with the camera on your other device (or the other way around) to clone your vault over — still fully encrypted, still no server involved, just a faster way to move data than emailing a backup file. Works best for small-to-medium vaults; for a large transaction history, use the backup file below instead.</p>
        <div class="settings-row"><div><div class="label">Show sync code</div><div class="desc">Display on the device that already has your data</div></div><button class="btn secondary small" id="show-sync-btn">Show</button></div>
        <div class="settings-row"><div><div class="label">Scan sync code</div><div class="desc">Use the camera on a new or other device</div></div><button class="btn secondary small" id="scan-sync-btn">Scan</button></div>
      </div>
      <div class="section-title"><h2>Backup file</h2></div>
      <div class="card">
        <p class="hint-text" style="margin-bottom:12px;">Your backup file is exported already encrypted — it's unreadable without your passphrase, so it's safe to store in cloud storage, email it to yourself, or move it to a new phone.</p>
        <div class="settings-row"><div><div class="label">Export encrypted backup</div></div><button class="btn secondary small" id="export-btn">Export</button></div>
        <div class="settings-row"><div><div class="label">Restore from backup</div></div><label class="btn secondary small" style="cursor:pointer;">Import<input type="file" id="import-file" accept="application/json" style="display:none;"></label></div>
      </div>
      <div class="section-title"><h2>Preferences</h2></div>
      <div class="card">
        <div class="settings-row"><div><div class="label">Currency</div></div>
          <select class="field" id="s-currency" style="width:100px;padding:8px;">
            ${['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY', 'INR', 'BDT'].map(c => `<option ${State.settings.currency === c ? 'selected' : ''}>${c}</option>`).join('')}
          </select>
        </div>
        <div class="settings-row"><div><div class="label">Theme</div></div>
          <select class="field" id="s-theme" style="width:120px;padding:8px;">
            ${['auto', 'light', 'dark'].map(t => `<option value="${t}" ${State.settings.theme === t ? 'selected' : ''}>${t[0].toUpperCase() + t.slice(1)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="section-title"><h2>Danger zone</h2></div>
      <div class="card"><div class="settings-row"><div><div class="label">Delete all data</div><div class="desc">Erases everything on this device permanently</div></div><button class="btn danger small" id="wipe-btn">Delete</button></div></div>
      <p class="hint-text" style="text-align:center;margin-top:18px;">Haven never sends your data anywhere. There is no account, no server, and no company that can see your finances.</p>
    `);
    $('#back-more').addEventListener('click', renderMore);
    $('#s-locktime').addEventListener('change', async (e) => { State.settings.lockTimeoutMinutes = parseInt(e.target.value, 10); await saveSettings(); resetInactivityTimer(); toast('Saved'); });
    $('#s-currency').addEventListener('change', async (e) => { State.settings.currency = e.target.value; await saveSettings(); toast('Saved'); });
    $('#s-theme').addEventListener('change', async (e) => { State.settings.theme = e.target.value; await saveSettings(); applyTheme(); toast('Saved'); });
    $('#lock-now-btn').addEventListener('click', lockNow);
    $('#change-pass-btn').addEventListener('click', openChangePassphraseSheet);
    $('#export-btn').addEventListener('click', exportBackup);
    $('#import-file').addEventListener('change', importBackup);
    $('#show-sync-btn').addEventListener('click', openShowSyncSheet);
    $('#scan-sync-btn').addEventListener('click', openScanSyncSheet);
    $('#wipe-btn').addEventListener('click', async () => {
      if (confirm('This permanently deletes ALL Haven data on this device. This cannot be undone. Continue?')) {
        if (confirm('Really sure? Type OK to confirm deletion.')) {
          await Haven_DB.clearAll();
          location.reload();
        }
      }
    });
  }

  function applyTheme() {
    const t = State.settings.theme || 'auto';
    if (t === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', t);
  }

  function openChangePassphraseSheet() {
    openSheet(`
      <div class="sheet-header"><h2>Change passphrase</h2><button class="close" data-close>✕</button></div>
      <form id="cp-form">
        <div class="form-group"><label>Current passphrase</label><input class="field" type="password" id="cp-old" required></div>
        <div class="form-group"><label>New passphrase</label><input class="field" type="password" id="cp-new" required minlength="8"></div>
        <div class="form-group"><label>Confirm new passphrase</label><input class="field" type="password" id="cp-confirm" required minlength="8"></div>
        <p class="error-text" id="cp-error"></p>
        <p class="hint-text">This re-encrypts your entire vault with the new passphrase. It may take a moment.</p>
        <div class="sheet-actions"><button type="submit" class="btn block">Change passphrase</button></div>
      </form>
    `);
    $('#cp-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const oldP = $('#cp-old').value, newP = $('#cp-new').value, conf = $('#cp-confirm').value;
      const err = $('#cp-error');
      const auth = await Haven_DB.get('meta', 'auth');
      try {
        const oldKey = await Haven_Crypto.deriveKey(oldP, auth.salt);
        const v = await Haven_Crypto.decrypt(oldKey, auth.verifier);
        if (v.v !== 'haven-verify') throw new Error('bad');
      } catch { err.textContent = 'Current passphrase is incorrect.'; return; }
      if (newP !== conf) { err.textContent = 'New passphrases do not match.'; return; }
      if (newP.length < 8) { err.textContent = 'New passphrase must be at least 8 characters.'; return; }
      const newSalt = Haven_Crypto.randomSaltB64();
      const newKey = await Haven_Crypto.deriveKey(newP, newSalt);
      key = newKey;
      const newVerifier = await Haven_Crypto.encrypt(newKey, { v: 'haven-verify', t: Date.now() });
      await Haven_DB.put('meta', { id: 'auth', salt: newSalt, verifier: newVerifier, iterations: Haven_Crypto.SECURITY_PARAMS.PBKDF2_ITERATIONS, createdAt: auth.createdAt });
      for (const a of State.accounts) await persist('accounts', a);
      for (const t of State.transactions) await persist('transactions', t);
      for (const c of State.categories) await persist('categories', c);
      for (const b of State.budgets) await persist('budgets', b);
      for (const g of State.goals) await persist('goals', g);
      await saveMerchantMap();
      await saveSettings();
      closeSheet();
      toast('Passphrase changed');
    });
  }

  async function buildVaultDumpObject() {
    const stores = ['meta', 'accounts', 'transactions', 'categories', 'budgets', 'goals', 'merchantMap'];
    const dump = {};
    for (const s of stores) dump[s] = await Haven_DB.getAll(s);
    return { app: 'haven', version: 1, exportedAt: new Date().toISOString(), stores: dump };
  }

  // Shared by file-restore and QR-sync: wipes this device and loads the
  // given (already-parsed) vault dump in its place. Returns true if applied.
  async function applyRestoredDump(parsed, confirmMessage) {
    if (!parsed || parsed.app !== 'haven' || !parsed.stores) {
      toast('That is not a valid Haven backup');
      return false;
    }
    if (!confirm(confirmMessage || 'This replaces all current data on this device with the restored backup. Continue?')) {
      return false;
    }
    await Haven_DB.clearAll();
    for (const [store, rows] of Object.entries(parsed.stores)) {
      for (const row of rows) await Haven_DB.put(store, row);
    }
    toast('Backup restored — reloading');
    setTimeout(() => location.reload(), 900);
    return true;
  }

  async function exportBackup() {
    const dump = await buildVaultDumpObject();
    const blob = new Blob([JSON.stringify(dump)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `haven-backup-${todayISO()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
    toast('Backup downloaded (still encrypted)');
  }

  async function importBackup(e) {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const text = await f.text();
      const parsed = JSON.parse(text);
      const applied = await applyRestoredDump(parsed, 'This replaces all current data on this device with the backup file. Continue?');
      if (!applied) e.target.value = '';
    } catch (err) {
      toast('Could not read that backup file');
      e.target.value = '';
    }
  }

  // ---------------------------------------------------------------- QR device sync
  async function openShowSyncSheet() {
    openSheet(`
      <div class="sheet-header"><h2>Show sync code</h2><button class="close" data-close>✕</button></div>
      <p class="hint-text" id="sync-show-status" style="margin-bottom:12px;">Preparing your sync code…</p>
      <div style="display:flex;justify-content:center;margin-bottom:12px;">
        <canvas id="sync-show-canvas" style="width:260px;height:260px;image-rendering:pixelated;border-radius:8px;"></canvas>
      </div>
      <p class="hint-text" style="text-align:center;">Open Settings → Scan sync code on your other device and point its camera here. Keep this screen open until it finishes.</p>
    `);
    const canvas = $('#sync-show-canvas');
    const status = $('#sync-show-status');
    // Building the dump/frames is async — if the user closes this sheet
    // before it resolves, bail out instead of starting an orphaned interval
    // that would keep redrawing a detached canvas forever.
    const stillOpen = () => document.body.contains(canvas);
    let dump;
    try {
      dump = await buildVaultDumpObject();
    } catch {
      if (stillOpen()) status.textContent = 'Could not read your data — try again.';
      return;
    }
    if (!stillOpen()) return;
    const { total, frames, isLarge } = await Haven_QRSync.buildFrames(JSON.stringify(dump));
    if (!stillOpen()) return;
    // isLarge is a standing condition for the whole sync, not a one-off
    // message — it must survive every subsequent status update below, not
    // just the first one (otherwise the interval overwrites it within a
    // fraction of a second and the user never gets to read it).
    const sizeNote = isLarge ? `This is a lot of data (${total} codes) — this may take a few minutes. For a large history, the backup file may be faster. ` : '';
    const describe = (frameNum) => total === 1
      ? sizeNote + 'Scan this single code on your other device.'
      : sizeNote + `Showing code ${frameNum} of ${total}… keep this open until the other device finishes.`;
    let i = 0;
    status.textContent = describe(1);
    Haven_QRSync.renderQRToCanvas(frames[0], canvas, { targetPx: 260 });
    const interval = setInterval(() => {
      i = (i + 1) % frames.length;
      Haven_QRSync.renderQRToCanvas(frames[i], canvas, { targetPx: 260 });
      status.textContent = describe(i + 1);
    }, Haven_QRSync.FRAME_INTERVAL_MS);
    activeSheetTeardown = () => clearInterval(interval);
  }

  function openScanSyncSheet() {
    openSheet(`
      <div class="sheet-header"><h2>Scan sync code</h2><button class="close" data-close>✕</button></div>
      <p class="hint-text" id="sync-scan-status" style="margin-bottom:12px;">Point your camera at the sync code shown on your other device.</p>
      <div style="display:flex;justify-content:center;margin-bottom:12px;">
        <video id="sync-scan-video" style="width:260px;height:260px;object-fit:cover;border-radius:8px;background:#000;" muted playsinline></video>
        <canvas id="sync-scan-canvas" style="display:none;"></canvas>
      </div>
      <p class="hint-text" style="text-align:center;">This replaces all data on this device with what's scanned in — make sure you're scanning the right vault.</p>
    `);
    const video = $('#sync-scan-video');
    const canvas = $('#sync-scan-canvas');
    const status = $('#sync-scan-status');
    const handle = Haven_QRSync.startScanning({
      video,
      canvas,
      onProgress: (s) => {
        status.textContent = s.total > 1 ? `Received ${s.received} of ${s.total} codes…` : 'Code received, finishing up…';
      },
      onComplete: async (parsed) => {
        const applied = await applyRestoredDump(parsed, 'This replaces all current data on this device with the scanned vault. Continue?');
        if (!applied) closeSheet();
      },
      onError: (err) => {
        if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
          status.textContent = 'Camera access was denied — allow camera access for Haven and try again.';
        } else {
          status.textContent = 'Could not use the camera on this device.';
        }
      },
    });
    activeSheetTeardown = () => handle.stop();
  }

  function renderInstallScreen() {
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream;
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
    render(`
      <button class="btn secondary small" id="back-more">‹ More</button>
      <div class="section-title"><h2>Install Haven</h2></div>
      <div class="card">
        ${isStandalone ? `<p>✅ You're already using Haven as an installed app.</p>` : isIOS ? `
          <h3 style="text-transform:none;color:var(--text-primary);font-size:15px;">On iPhone / iPad</h3>
          <ol style="padding-left:18px;line-height:1.9;font-size:14px;">
            <li>Open this page in <b>Safari</b></li>
            <li>Tap the <b>Share</b> icon (square with an arrow)</li>
            <li>Scroll down and tap <b>Add to Home Screen</b></li>
            <li>Tap <b>Add</b> — Haven now opens full-screen like any other app, and works offline</li>
          </ol>` : `
          <h3 style="text-transform:none;color:var(--text-primary);font-size:15px;">On Android</h3>
          <ol style="padding-left:18px;line-height:1.9;font-size:14px;">
            <li>Open this page in <b>Chrome</b></li>
            <li>Tap the <b>⋮</b> menu, then <b>Install app</b> (or <b>Add to Home screen</b>)</li>
            <li>Confirm — Haven now opens full-screen and works offline</li>
          </ol>
          <button class="btn block" id="native-install-btn" style="margin-top:10px;">Install now</button>`}
      </div>
    `);
    $('#back-more').addEventListener('click', renderMore);
    const nib = $('#native-install-btn');
    if (nib) nib.addEventListener('click', async () => {
      if (deferredInstallPrompt) { deferredInstallPrompt.prompt(); await deferredInstallPrompt.userChoice; deferredInstallPrompt = null; }
      else toast('Use the browser menu to install');
    });
  }

  // ---------------------------------------------------------------- sheet helper
  let activeSheetTeardown = null; // e.g. stops a QR sync camera/timer when its sheet closes
  function openSheet(innerHtml) {
    closeSheet();
    const backdrop = document.createElement('div');
    backdrop.className = 'sheet-backdrop';
    backdrop.id = 'active-sheet';
    backdrop.innerHTML = `<div class="sheet"><div class="sheet-handle"></div>${innerHtml}</div>`;
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeSheet(); });
    document.body.appendChild(backdrop);
    const closeBtn = backdrop.querySelector('[data-close]');
    if (closeBtn) closeBtn.addEventListener('click', closeSheet);
  }
  function closeSheet() {
    if (activeSheetTeardown) { try { activeSheetTeardown(); } catch {} activeSheetTeardown = null; }
    const el = document.getElementById('active-sheet');
    if (el) el.remove();
  }

  // ---------------------------------------------------------------- PWA plumbing
  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      });
    }
  }
  function setupInstallPrompt() {
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstallPrompt = e; });
  }
  function watchOffline() {
    function update() { updateOfflinePill(); }
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
  }
  function updateOfflinePill() {
    const pill = document.getElementById('offline-pill');
    if (!pill) return;
    pill.classList.toggle('hidden', navigator.onLine);
  }

  return { boot };
})();

document.addEventListener('DOMContentLoaded', Haven.boot);
