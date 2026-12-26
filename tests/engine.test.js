// LedgerPilot JavaScript engine tests. Author: Aryanmouli Cherupalli.
const test = require('node:test');
const assert = require('node:assert');
const { blankState, handle, categorize } = require('../lib/engine');

const NOW = '2026-12-26T09:30:00';
const run = (state, command, now = NOW) => handle(state, command, { now });

test('help lists money commands', () => {
  const reply = run(blankState(), 'help').reply;
  assert.match(reply, /spent 42 on groceries/);
  assert.match(reply, /never moves money/);
});

test('expense categorizes and verifies', () => {
  const state = blankState();
  const result = run(state, 'spent 42 on groceries');
  assert.match(result.reply, /category groceries/);
  assert.strictEqual(state.transactions[0].amount, 42);
  assert.strictEqual(result.verified, true);
  assert.strictEqual(categorize('internet'), 'utilities');
  assert.strictEqual(categorize('mystery'), 'other');
});

test('income, balance and savings rate', () => {
  const state = blankState();
  run(state, 'earned 1200 from freelance');
  run(state, 'spent 200 on rent');
  const reply = run(state, 'balance').reply;
  assert.match(reply, /\$1,000\.00/);
  assert.match(reply, /savings rate 83%/);
});

test('budget warns when over', () => {
  const state = blankState();
  run(state, 'set budget groceries 100');
  run(state, 'spent 60 on groceries');
  assert.match(run(state, 'spent 55 on groceries').reply, /over budget/);
  assert.match(run(state, 'budgets').reply, /OVER/);
});

test('breakdown percentages', () => {
  const state = blankState();
  run(state, 'spent 75 on groceries');
  run(state, 'spent 25 on coffee');
  assert.match(run(state, 'breakdown').reply, /groceries: \$75\.00 \(75%\)/);
});

test('goal deadline monthly figure and add', () => {
  const state = blankState();
  assert.match(run(state, 'save 5000 for laptop by 2027-06').reply, /\$833\.33/);
  assert.strictEqual(run(state, 'save 500 for laptop').verified, false);
  assert.match(run(state, 'add 250 to laptop goal').reply, /\(5%\)/);
});

test('bill due date and paid mark move no money', () => {
  const state = blankState();
  assert.match(run(state, 'bill rent 1200 due day 1').reply, /never pay bills/);
  assert.match(run(state, 'paid bill rent').reply, /no money was moved/);
  assert.match(run(state, 'bills').reply, /marked paid/);
});

test('debt payoff and below interest honesty', () => {
  assert.match(run(blankState(), 'debt card 3000 at 22% paying 150 monthly').reply, /clears in 26 month\(s\)/);
  assert.match(run(blankState(), 'debt card 10000 at 24% paying 100 monthly').reply, /does not cover/);
});

test('compound, split and convert maths', () => {
  assert.match(run(blankState(), 'if i save 200 monthly at 5% for 10 years').reply, /you put in \$24,000\.00/);
  assert.match(run(blankState(), 'split 86 between 4 people tip 18%').reply, /\$25\.37 each/);
  assert.match(run(blankState(), 'convert 100 at rate 83.5').reply, /8,350\.00/);
});

test('export csv and compare months', () => {
  const state = blankState();
  run(state, 'spent 100 on groceries', '2026-11-10T09:00:00');
  run(state, 'spent 160 on groceries');
  assert.match(run(state, 'export csv').reply, /2026-12-26,expense,160\.00,groceries,groceries/);
  assert.match(run(state, 'compare this month with last month').reply, /\$60\.00 more spent/);
});

test('approval gates delete all', () => {
  const state = blankState();
  run(state, 'spent 42 on groceries');
  assert.match(run(state, 'delete all transactions').reply, /Approval 1 needed \(risk high\)/);
  assert.strictEqual(state.transactions.length, 1);
  run(state, 'reject 1');
  assert.strictEqual(state.transactions.length, 1);
  run(state, 'delete all transactions');
  assert.strictEqual(run(state, 'approve 2').verified, true);
  assert.strictEqual(state.transactions.length, 0);
});

test('reminder, follow up and briefing', () => {
  const state = blankState();
  assert.match(run(state, 'remind me tomorrow at 9am to check the rent').reply, /2026-12-27 09:00/);
  run(state, 'follow up on the refund');
  assert.match(run(state, 'follow ups').reply, /the refund/);
  run(state, 'bill internet 90 due day 28');
  assert.match(run(state, 'briefing').reply, /Bill due in 2 day\(s\): internet/);
});

test('unknown question is honest demo', () => {
  const result = run(blankState(), 'what stock should i buy today');
  assert.strictEqual(result.tool, 'demo');
  assert.match(result.reply, /Offline demo mode/);
  assert.strictEqual(result.verified, false);
});
