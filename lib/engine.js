// LedgerPilot Agent engine (mobile and web). Author: Aryanmouli Cherupalli.
// MIT License. Mirrors desktop/agent.py: expense and income logging with
// categories, budgets, savings goals, recurring bills, debt payoff and
// compound maths, bill splitting, breakdowns, CSV export, memory,
// approval inbox, reminders, follow ups, daily briefing. Gemini governs
// general questions through lib/gemini.ts when a key is present; with no
// working key the app says plainly it is in offline demo mode and every
// local tool still works. Money is never moved and bills are never paid.

const APPROVAL_TTL_HOURS = 48;
const CATEGORY_WORDS = [
  ['groceries', 'grocery groceries supermarket milk bread vegetables fruit market'],
  ['dining', 'restaurant cafe coffee lunch dinner pizza burger takeout delivery'],
  ['transport', 'uber lyft taxi bus train metro gas fuel parking toll flight'],
  ['housing', 'rent mortgage landlord apartment'],
  ['utilities', 'electric electricity water internet wifi phone utility'],
  ['subscriptions', 'netflix spotify subscription youtube prime hulu gym membership'],
  ['health', 'pharmacy doctor dentist medicine hospital clinic'],
  ['shopping', 'amazon clothes shoes shopping laptop gadget store'],
  ['education', 'course book tuition class exam school'],
  ['fun', 'movie game concert ticket travel hotel vacation'],
];
const HELP = `LedgerPilot commands (plain words work):
- spent 42 on groceries / paid 90 for internet / earned 1200 from freelance
- transactions / balance / summary / breakdown / biggest expense
- compare this month with last month
- set budget groceries 400 / budgets
- save 5000 for laptop by 2027-06 / add 200 to laptop goal / goals
- bill rent 1200 due day 1 / bills / paid bill rent
- debt card 3000 at 22% paying 150 monthly
- if i save 200 monthly at 5% for 10 years
- split 86 between 4 people tip 18%
- convert 100 at rate 83.5
- export csv
- remember my currency is $ / remember my payday is day 15
- what do you remember / forget memory
- delete all transactions (asks approval first)
- approvals / approve <id> / reject <id> / snooze <id> / edit approval <id>: <note>
- remind me tomorrow at 9am to <thing> / reminders / done reminder <id>
- follow up on <thing> / follow ups / resolve follow up <id>
- briefing / help
LedgerPilot never moves money or pays bills. Anything else goes to Gemini when a key is set, otherwise offline demo mode says so plainly.`;

function blankState() {
  return { preferences: {}, transactions: [], budgets: {}, goals: [], bills: [],
    approvals: [], reminders: [], followUps: [],
    counters: { transaction: 0, goal: 0, bill: 0, approval: 0, reminder: 0, followUp: 0 } };
}
const num = (s) => parseFloat(String(s).replace(/,/g, ''));
function money(state, amount) {
  const symbol = (state.preferences && state.preferences.currency) || '$';
  const sign = amount < 0 ? '-' : '';
  return `${sign}${symbol}${Math.abs(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function categorize(text) {
  const low = text.toLowerCase();
  for (const [name, words] of CATEGORY_WORDS) {
    if (words.split(' ').some((w) => new RegExp(`\\b${w}\\b`).test(low))) return name;
  }
  return 'other';
}
const monthKey = (d) => d.toISOString().slice(0, 7);
function monthTotals(state, key) {
  let income = 0; let spent = 0;
  for (const t of state.transactions) {
    if (t.date.slice(0, 7) !== key) continue;
    if (t.kind === 'income') income += t.amount; else spent += t.amount;
  }
  return [income, spent];
}
function nextDue(day, now) {
  let year = now.getFullYear(); let month = now.getMonth();
  for (let i = 0; i < 3; i += 1) {
    const due = new Date(year, month, Math.min(day, 28), 9, 0);
    if (due.toDateString() === now.toDateString() || due > now) return due;
    month += 1; if (month > 11) { month = 0; year += 1; }
  }
  return new Date(year, month, Math.min(day, 28), 9, 0);
}
function briefing(state, now) {
  const [income, spent] = monthTotals(state, monthKey(now));
  const lines = [`Daily money briefing for ${now.toISOString().slice(0, 10)}`,
    `This month so far: income ${money(state, income)}, spent ${money(state, spent)}, left ${money(state, income - spent)}.`];
  for (const category of Object.keys(state.budgets).sort()) {
    const limit = state.budgets[category];
    const used = state.transactions.filter((t) => t.kind === 'expense' && t.category === category && t.date.slice(0, 7) === monthKey(now)).reduce((a, t) => a + t.amount, 0);
    if (limit && used >= limit) lines.push(`Over budget: ${category} ${money(state, used)} of ${money(state, limit)}.`);
    else if (limit && used / limit >= 0.8) lines.push(`Near budget: ${category} ${money(state, used)} of ${money(state, limit)}.`);
  }
  for (const bill of state.bills) {
    const due = nextDue(bill.day, now);
    const days = Math.round((due - now) / 86400000);
    if (days <= 7 && bill.paidFor !== monthKey(due)) lines.push(`Bill due in ${Math.max(days, 0)} day(s): ${bill.name} ${money(state, bill.amount)} on ${due.toISOString().slice(0, 10)}.`);
  }
  for (const goal of state.goals) {
    if (goal.saved < goal.target) lines.push(`Goal ${goal.name}: ${money(state, goal.saved)} of ${money(state, goal.target)} saved.`);
  }
  lines.push(`Open reminders: ${state.reminders.filter((r) => !r.done).length}. Open follow ups: ${state.followUps.filter((f) => !f.done).length}.`);
  return lines.join('\n');
}
function addApproval(state, kind, title, risk, consequence, now) {
  state.counters.approval += 1;
  const item = { id: state.counters.approval, kind, title, risk, consequence,
    status: 'pending', createdAt: now.toISOString(), snoozedUntil: null, note: '' };
  state.approvals.push(item);
  return item;
}
const res = (state, tool, plan, reply, verified = true, mode = 'demo') =>
  ({ state, tool, plan, reply, verified, mode });

function handle(state, command, options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const text = (command || '').trim();
  const low = text.toLowerCase();
  for (const a of state.approvals) {
    if (a.status === 'pending' && now - new Date(a.createdAt) > APPROVAL_TTL_HOURS * 3600000) a.status = 'expired';
  }
  let m;
  if (['help', 'commands', '?'].includes(low)) return res(state, 'help', 'show the command list', HELP);
  if (['briefing', 'daily briefing', 'money briefing'].includes(low)) return res(state, 'briefing', 'sum this month, budgets, bills, goals', briefing(state, now));

  m = text.match(/^remember my (\w+) is (.+)$/i);
  if (m) {
    let value = m[2].trim();
    if (m[1].toLowerCase() === 'payday') value = value.replace(/^day\s+/, '');
    state.preferences[m[1].toLowerCase()] = value;
    return res(state, 'remember', `store preference ${m[1]}`, `Remembered: your ${m[1].toLowerCase()} is ${value}.`, state.preferences[m[1].toLowerCase()] === value);
  }
  if (['what do you remember', 'memory', 'preferences'].includes(low)) {
    const keys = Object.keys(state.preferences).sort();
    if (!keys.length) return res(state, 'memory', 'read preference memory', 'I remember nothing yet. Try: remember my currency is $');
    return res(state, 'memory', 'read preference memory', 'What I remember:\n' + keys.map((k) => `- ${k}: ${state.preferences[k]}`).join('\n'));
  }
  if (['forget memory', 'clear memory'].includes(low)) {
    const item = addApproval(state, 'clear_memory', 'Clear preference memory', 'medium', 'All remembered preferences are removed. Transactions, budgets and goals stay.', now);
    return res(state, 'approval', 'ask before clearing memory', `Approval ${item.id} needed (risk ${item.risk}): ${item.consequence} Say approve ${item.id} or reject ${item.id}.`);
  }
  if (['delete all transactions', 'clear transactions'].includes(low)) {
    const item = addApproval(state, 'delete_transactions', 'Delete all transactions', 'high', `All ${state.transactions.length} logged transactions are removed for good. Budgets, goals and bills stay.`, now);
    return res(state, 'approval', 'ask before deleting transactions', `Approval ${item.id} needed (risk ${item.risk}): ${item.consequence} Say approve ${item.id} or reject ${item.id}.`);
  }
  if (low === 'approvals') {
    const pending = state.approvals.filter((a) => a.status === 'pending');
    if (!pending.length) return res(state, 'approvals', 'list approval inbox', 'Approval inbox is empty.');
    return res(state, 'approvals', 'list approval inbox', 'Waiting for your yes:\n' + pending.map((a) => `${a.id}. [${a.risk} risk] ${a.title} - ${a.consequence}`).join('\n'));
  }
  m = low.match(/^(approve|reject|snooze) (\d+)$/);
  if (m) {
    const item = state.approvals.find((a) => a.id === Number(m[2]));
    if (!item || item.status !== 'pending') return res(state, 'approval', 'find the approval', `No pending approval ${m[2]}.`, false);
    if (m[1] === 'snooze') { item.snoozedUntil = new Date(now.getTime() + 86400000).toISOString(); return res(state, 'approval', 'snooze the request', `Snoozed approval ${item.id} for 24 hours. Nothing was changed.`); }
    if (m[1] === 'reject') { item.status = 'rejected'; return res(state, 'approval', 'reject the request', `Rejected approval ${item.id}. Nothing was changed.`); }
    item.status = 'approved';
    if (item.kind === 'delete_transactions') { const c = state.transactions.length; state.transactions = []; return res(state, 'approval', 'delete after approval', `Approved. Deleted ${c} transactions. Verified: the log is now empty.`, state.transactions.length === 0); }
    if (item.kind === 'clear_memory') { state.preferences = {}; return res(state, 'approval', 'clear memory after approval', 'Approved. Preference memory cleared. Verified: nothing is remembered now.', Object.keys(state.preferences).length === 0); }
    return res(state, 'approval', 'approve the request', `Approved ${item.id}.`);
  }
  m = low.match(/^edit approval (\d+):\s*(.+)$/);
  if (m) {
    const item = state.approvals.find((a) => a.id === Number(m[1]));
    if (!item) return res(state, 'approval', 'find the approval', 'No such approval.', false);
    item.note = m[2].trim();
    return res(state, 'approval', 'add a note to the request', `Approval ${item.id} note saved: ${item.note}`);
  }
  m = low.match(/^(?:spent|paid|bought)\s+\$?([\d,]+(?:\.\d+)?)\s+(?:on|for)\s+(.+)$/);
  if (m) {
    const amount = num(m[1]); const label = m[2].trim(); const category = categorize(label);
    state.counters.transaction += 1;
    const entry = { id: state.counters.transaction, kind: 'expense', amount, label, category, date: now.toISOString().slice(0, 10) };
    state.transactions.push(entry);
    let reply = `Logged expense ${entry.id}: ${money(state, amount)} on ${label} (category ${category}).`;
    const limit = state.budgets[category];
    if (limit) {
      const used = state.transactions.filter((t) => t.kind === 'expense' && t.category === category && t.date.slice(0, 7) === monthKey(now)).reduce((a, t) => a + t.amount, 0);
      reply += ` ${category} this month: ${money(state, used)} of ${money(state, limit)} budget${used > limit ? ' - over budget.' : '.'}`;
    }
    return res(state, 'expense', 'log the expense and check its budget', reply, state.transactions[state.transactions.length - 1].id === entry.id);
  }
  m = low.match(/^(?:earned|received|got paid|income)\s+\$?([\d,]+(?:\.\d+)?)(?:\s+from\s+(.+))?$/);
  if (m) {
    const amount = num(m[1]); const label = (m[2] || 'income').trim();
    state.counters.transaction += 1;
    const entry = { id: state.counters.transaction, kind: 'income', amount, label, category: 'income', date: now.toISOString().slice(0, 10) };
    state.transactions.push(entry);
    const [income, spent] = monthTotals(state, monthKey(now));
    return res(state, 'income', 'log the income', `Logged income ${entry.id}: ${money(state, amount)} from ${label}. This month left: ${money(state, income - spent)}.`, true);
  }
  if (['transactions', 'history', 'log'].includes(low)) {
    if (!state.transactions.length) return res(state, 'transactions', 'read the log', 'No transactions logged yet. Try: spent 42 on groceries');
    return res(state, 'transactions', 'read the log', 'Latest transactions:\n' + state.transactions.slice(-15).map((t) => `${t.id}. ${t.date} ${t.kind} ${money(state, t.amount)} ${t.label} (${t.category})`).join('\n'));
  }
  if (['balance', 'summary', 'how much is left'].includes(low)) {
    const [income, spent] = monthTotals(state, monthKey(now));
    const allIncome = state.transactions.filter((t) => t.kind === 'income').reduce((a, t) => a + t.amount, 0);
    const allSpent = state.transactions.filter((t) => t.kind === 'expense').reduce((a, t) => a + t.amount, 0);
    const rate = income ? Math.round(100 * (income - spent) / income) : 0;
    return res(state, 'summary', 'sum income and spending', `This month: income ${money(state, income)}, spent ${money(state, spent)}, left ${money(state, income - spent)} (savings rate ${rate}%).\nAll time logged: income ${money(state, allIncome)}, spent ${money(state, allSpent)}, left ${money(state, allIncome - allSpent)}.`);
  }
  if (['breakdown', 'categories', 'where did my money go'].includes(low)) {
    const totals = {};
    for (const t of state.transactions) if (t.kind === 'expense' && t.date.slice(0, 7) === monthKey(now)) totals[t.category] = (totals[t.category] || 0) + t.amount;
    const names = Object.keys(totals);
    if (!names.length) return res(state, 'breakdown', 'group spending by category', 'No spending logged this month yet.');
    const total = names.reduce((a, n) => a + totals[n], 0);
    const lines = names.sort((a, b) => totals[b] - totals[a]).map((n) => `- ${n}: ${money(state, totals[n])} (${Math.round(100 * totals[n] / total)}%)`);
    return res(state, 'breakdown', 'group spending by category', `Spending this month by category (total ${money(state, total)}):\n${lines.join('\n')}`);
  }
  if (['biggest expense', 'largest expense'].includes(low)) {
    const expenses = state.transactions.filter((t) => t.kind === 'expense');
    if (!expenses.length) return res(state, 'biggest', 'find the largest expense', 'No expenses logged yet.');
    const top = expenses.reduce((a, t) => (t.amount > a.amount ? t : a));
    return res(state, 'biggest', 'find the largest expense', `Biggest expense: ${money(state, top.amount)} on ${top.label} (${top.category}, ${top.date}).`);
  }
  if (low.includes('compare') && low.includes('last month')) {
    const last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const [ci, cs] = monthTotals(state, monthKey(now));
    const [oi, os] = monthTotals(state, monthKey(last));
    const change = cs - os;
    const word = change > 0 ? 'more' : change < 0 ? 'less' : 'the same';
    return res(state, 'compare', 'compare two months', `This month spent ${money(state, cs)} (income ${money(state, ci)}). Last month spent ${money(state, os)} (income ${money(state, oi)}). That is ${money(state, Math.abs(change))} ${word} spent.`);
  }
  m = low.match(/^set budget (\w+) \$?([\d,]+(?:\.\d+)?)$/);
  if (m) { state.budgets[m[1]] = num(m[2]); return res(state, 'budget', 'store the monthly budget', `Budget set: ${m[1]} ${money(state, state.budgets[m[1]])} per month.`, true); }
  if (low === 'budgets') {
    const names = Object.keys(state.budgets).sort();
    if (!names.length) return res(state, 'budgets', 'read budgets', 'No budgets yet. Try: set budget groceries 400');
    const lines = names.map((category) => {
      const limit = state.budgets[category];
      const used = state.transactions.filter((t) => t.kind === 'expense' && t.category === category && t.date.slice(0, 7) === monthKey(now)).reduce((a, t) => a + t.amount, 0);
      return `- ${category}: ${money(state, used)} of ${money(state, limit)} (${limit ? Math.round(100 * used / limit) : 0}%), ${money(state, limit - used)} left${used > limit ? ' OVER' : ''}`;
    });
    return res(state, 'budgets', 'compare spending with budgets', `Budgets this month:\n${lines.join('\n')}`);
  }
  m = low.match(/^save \$?([\d,]+(?:\.\d+)?) for (.+?)(?: by (\d{4}-\d{2}))?$/);
  if (m) {
    const target = num(m[1]); const name = m[2].trim();
    if (state.goals.some((g) => g.name === name)) return res(state, 'goal', 'check for a duplicate goal', `A goal named ${name} already exists. Add to it instead.`, false);
    state.counters.goal += 1;
    const goal = { id: state.counters.goal, name, target, saved: 0, by: m[3] || null };
    state.goals.push(goal);
    let reply = `Goal saved: ${money(state, target)} for ${name}.`;
    if (goal.by) {
      const [y, mo] = goal.by.split('-').map(Number);
      const months = Math.max(1, (y - now.getFullYear()) * 12 + mo - (now.getMonth() + 1));
      reply += ` By ${goal.by} that is about ${money(state, target / months)} per month for ${months} month(s).`;
    }
    return res(state, 'goal', 'store the savings goal', reply, true);
  }
  m = low.match(/^add \$?([\d,]+(?:\.\d+)?) to (.+?) goal$/);
  if (m) {
    const amount = num(m[1]); const name = m[2].trim();
    const goal = state.goals.find((g) => g.name === name);
    if (!goal) return res(state, 'goal', 'find the goal', `No goal named ${name}. Create it first with: save 1000 for ${name}`, false);
    goal.saved += amount;
    const pct = goal.target ? Math.round(100 * goal.saved / goal.target) : 0;
    return res(state, 'goal', 'add to the goal and verify', `${name}: ${money(state, goal.saved)} of ${money(state, goal.target)} (${pct}%).${goal.saved >= goal.target ? ' Goal reached.' : ''}`, true);
  }
  if (low === 'goals') {
    if (!state.goals.length) return res(state, 'goals', 'read goals', 'No savings goals yet. Try: save 5000 for laptop by 2027-06');
    return res(state, 'goals', 'read goals', 'Savings goals:\n' + state.goals.map((g) => `- ${g.name}: ${money(state, g.saved)} of ${money(state, g.target)} (${g.target ? Math.round(100 * g.saved / g.target) : 0}%)${g.by ? `, by ${g.by}` : ''}`).join('\n'));
  }
  m = low.match(/^bill (.+?) \$?([\d,]+(?:\.\d+)?) due day (\d{1,2})$/);
  if (m) {
    const name = m[1].trim(); const amount = num(m[2]); const day = Number(m[3]);
    if (day < 1 || day > 31) return res(state, 'bill', 'check the due day', 'Due day must be between 1 and 31.', false);
    let bill = state.bills.find((b) => b.name === name);
    if (bill) { bill.amount = amount; bill.day = day; } else {
      state.counters.bill += 1;
      bill = { id: state.counters.bill, name, amount, day, paidFor: null };
      state.bills.push(bill);
    }
    const due = nextDue(day, now);
    return res(state, 'bill', 'store the recurring bill', `Bill saved: ${name} ${money(state, amount)} due day ${day}. Next due ${due.toISOString().slice(0, 10)}. I only remind you; I never pay bills.`);
  }
  if (low === 'bills') {
    if (!state.bills.length) return res(state, 'bills', 'read bills', 'No bills yet. Try: bill rent 1200 due day 1');
    const lines = state.bills.map((bill) => {
      const due = nextDue(bill.day, now);
      return `- ${bill.name}: ${money(state, bill.amount)} due ${due.toISOString().slice(0, 10)}${bill.paidFor === monthKey(due) ? ' (marked paid)' : ''}`;
    });
    const total = state.bills.reduce((a, b) => a + b.amount, 0);
    return res(state, 'bills', 'read bills and next due dates', `Recurring bills:\n${lines.join('\n')}\nTotal per month: ${money(state, total)}.`);
  }
  m = low.match(/^paid bill (.+)$/);
  if (m) {
    const bill = state.bills.find((b) => b.name === m[1].trim());
    if (!bill) return res(state, 'bill', 'find the bill', `No bill named ${m[1].trim()}.`, false);
    bill.paidFor = monthKey(nextDue(bill.day, now));
    return res(state, 'bill', 'mark the bill paid and log it', `Marked ${bill.name} paid for ${bill.paidFor}. That records your word only; no money was moved.`, true);
  }
  m = low.match(/^debt (.+?) \$?([\d,]+(?:\.\d+)?) at ([\d.]+)% paying \$?([\d,]+(?:\.\d+)?) monthly$/);
  if (m) {
    const name = m[1].trim(); const balance = num(m[2]); const apr = parseFloat(m[3]); const payment = num(m[4]);
    const rate = apr / 100 / 12; const first = balance * rate;
    if (payment <= first) return res(state, 'debt', 'run the payoff maths', `Honest answer: ${money(state, payment)} a month does not cover the first month interest of about ${money(state, first)} on ${name}, so the balance would grow, not shrink. A higher payment is needed before a payoff date exists.`);
    let months = 0; let totalInterest = 0; let remaining = balance;
    while (remaining > 0 && months < 1200) { const interest = remaining * rate; totalInterest += interest; remaining = remaining + interest - payment; months += 1; }
    return res(state, 'debt', 'run the payoff maths', `${name}: ${money(state, balance)} at ${apr}% APR paying ${money(state, payment)} monthly clears in ${months} month(s) (${Math.floor(months / 12)} year(s), ${months % 12} month(s)), with about ${money(state, totalInterest)} total interest. Arithmetic on your numbers, not financial advice.`);
  }
  m = low.match(/^if i save \$?([\d,]+(?:\.\d+)?) monthly at ([\d.]+)% for ([\d.]+) years?$/);
  if (m) {
    const monthly = num(m[1]); const rate = parseFloat(m[2]) / 100 / 12; const months = Math.floor(parseFloat(m[3]) * 12);
    const future = rate === 0 ? monthly * months : monthly * ((Math.pow(1 + rate, months) - 1) / rate);
    return res(state, 'compound', 'run compound savings maths', `Saving ${money(state, monthly)} monthly at ${m[2]}% for ${months} months: you put in ${money(state, monthly * months)} and the maths gives about ${money(state, future)} (about ${money(state, future - monthly * months)} growth). A projection, not a promise.`);
  }
  m = low.match(/^split \$?([\d,]+(?:\.\d+)?) between (\d+) people(?: tip ([\d.]+)%)?$/);
  if (m) {
    const total = num(m[1]); const people = Number(m[2]); const tip = parseFloat(m[3] || '0');
    if (people < 1) return res(state, 'split', 'check the headcount', 'Split needs at least 1 person.', false);
    const grand = total * (1 + tip / 100);
    return res(state, 'split', 'split the bill with tip', `${money(state, total)} plus ${tip.toFixed(0)}% tip is ${money(state, grand)}. Between ${people} people that is ${money(state, grand / people)} each.`);
  }
  m = low.match(/^convert \$?([\d,]+(?:\.\d+)?) at rate ([\d.]+)$/);
  if (m) {
    const amount = num(m[1]); const rate = parseFloat(m[2]);
    return res(state, 'convert', 'convert with your rate', `${amount.toLocaleString('en-US', { minimumFractionDigits: 2 })} at your rate ${rate} is ${(amount * rate).toLocaleString('en-US', { minimumFractionDigits: 2 })}. I used only the rate you gave; I do not invent live exchange rates.`);
  }
  if (['export csv', 'export'].includes(low)) {
    const rows = ['date,kind,amount,label,category', ...state.transactions.map((t) => `${t.date},${t.kind},${t.amount.toFixed(2)},${t.label.replace(/,/g, ' ')},${t.category}`)];
    return res(state, 'export', 'build CSV from the log', `CSV export (copy it into a .csv file):\n${rows.join('\n')}`);
  }
  m = low.match(/^remind me (tomorrow|today)(?: at (\d{1,2})(?::(\d{2}))?\s*(am|pm)?)? to (.+)$/);
  if (m) {
    const due = new Date(now); if (m[1] === 'tomorrow') due.setDate(due.getDate() + 1);
    let hour = Number(m[2] || 9); const minute = Number(m[3] || 0);
    if (m[4] === 'pm' && hour < 12) hour += 12;
    if (m[4] === 'am' && hour === 12) hour = 0;
    due.setHours(hour, minute, 0, 0);
    state.counters.reminder += 1;
    const item = { id: state.counters.reminder, title: m[5].trim(), due: due.toISOString(), done: false };
    state.reminders.push(item);
    return res(state, 'reminder', 'store the reminder', `Reminder ${item.id}: ${item.title} at ${due.toISOString().slice(0, 10)} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}.`, true);
  }
  if (low === 'reminders') {
    const open = state.reminders.filter((r) => !r.done);
    if (!open.length) return res(state, 'reminders', 'read reminders', 'No open reminders.');
    return res(state, 'reminders', 'read reminders', 'Open reminders:\n' + open.map((r) => `${r.id}. ${r.title} at ${r.due.slice(0, 16)}`).join('\n'));
  }
  m = low.match(/^done reminder (\d+)$/);
  if (m) {
    const item = state.reminders.find((r) => r.id === Number(m[1]));
    if (!item) return res(state, 'reminder', 'find the reminder', 'No such reminder.', false);
    item.done = true;
    return res(state, 'reminder', 'close the reminder', `Reminder ${item.id} done: ${item.title}.`, true);
  }
  m = low.match(/^follow up on (.+)$/);
  if (m) {
    state.counters.followUp += 1;
    const item = { id: state.counters.followUp, title: m[1].trim(), done: false, createdAt: now.toISOString() };
    state.followUps.push(item);
    return res(state, 'followup', 'track the open thread', `Follow up ${item.id} tracked: ${item.title}. It stays open until you resolve it.`, true);
  }
  if (['follow ups', 'followups'].includes(low)) {
    const open = state.followUps.filter((f) => !f.done);
    if (!open.length) return res(state, 'followup', 'read follow ups', 'No open follow ups.');
    return res(state, 'followup', 'read follow ups', 'Open follow ups:\n' + open.map((f) => `${f.id}. ${f.title}`).join('\n'));
  }
  m = low.match(/^resolve follow up (\d+)$/);
  if (m) {
    const item = state.followUps.find((f) => f.id === Number(m[1]));
    if (!item) return res(state, 'followup', 'find the follow up', 'No such follow up.', false);
    item.done = true;
    return res(state, 'followup', 'close the follow up', `Follow up ${item.id} resolved: ${item.title}.`, true);
  }
  if (options.geminiAnswer) return res(state, 'gemini', 'ask Gemini, local tools checked first', options.geminiAnswer, true, 'live');
  return res(state, 'demo', 'no local tool matched, no working key', 'Offline demo mode: no working Gemini key, so I will not invent an answer. Every local money tool still works. Type help for commands.', false, options.mode || 'demo');
}

module.exports = { blankState, handle, briefing, categorize };
