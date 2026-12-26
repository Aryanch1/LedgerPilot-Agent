# LedgerPilot Agent

A Jarvis like money helper assistant built by Aryanmouli Cherupalli.
You speak in plain words. LedgerPilot plans the step, uses its tools,
verifies the result against what it stored, and reports back plainly.

LedgerPilot never moves money, never pays a bill, and never gives
personal financial advice. It does honest arithmetic on numbers you
give it, and it says so every time.

## Who it helps

Anyone who wants a clear picture of their money without a spreadsheet:
students, freelancers, and busy builders who log spending in one line
and want budgets, goals and bills watched for them.

## What it does

- Log money in plain words: `spent 42 on groceries`, `paid 90 for
  internet`, `earned 1200 from freelance`. Categories are picked
  automatically (groceries, dining, transport, housing, utilities,
  subscriptions, health, shopping, education, fun, other).
- Monthly budgets with warnings: `set budget groceries 400`, then
  every grocery expense reports the running total and flags over
  budget plainly. `budgets` shows used, percent and left per category.
- Savings goals: `save 5000 for laptop by 2027-06` gives the needed
  amount per month. `add 250 to laptop goal` tracks progress.
- Recurring bills: `bill rent 1200 due day 1`, `bills`, and
  `paid bill rent` to mark one paid. It only reminds; it never pays.
- Debt payoff maths: `debt card 3000 at 22% paying 150 monthly` gives
  the payoff time and total interest, and honestly refuses a payoff
  date when the payment does not cover the first month of interest.
- Compound savings maths: `if i save 200 monthly at 5% for 10 years`.
- Bill splitting: `split 86 between 4 people tip 18%`.
- Currency conversion with your own rate only:
  `convert 100 at rate 83.5`. Live rates are never invented.
- `balance`, `breakdown`, `biggest expense`,
  `compare this month with last month`, and `export csv`.
- Preference memory that persists and can be viewed and cleared:
  `remember my currency is $`, `what do you remember`, `forget memory`.
- An approval inbox for destructive steps (delete all transactions,
  clear memory) with risk labels, a plain consequence line, and
  approve, edit, reject and snooze actions. Stale requests expire
  after 48 hours.
- Reminders and follow ups in plain words, closed only when resolved.
- A daily money briefing: this month so far, budget warnings, bills
  due within a week, goal progress, open reminders and follow ups.
- Voice input and voice output where the platform allows (web speech
  tools), with a typed fallback that says so plainly.

## How it works

Every command runs the same agent loop: understand the request, plan
the tool call, use the tool, verify against stored state, report back.
Local tools always work offline. General questions go to Gemini when a
key is present; with no working key the agent runs in clearly labelled
offline demo mode and refuses to invent an answer.

The Gemini key is never in code and never stored in state. On desktop
and web it comes from the `GEMINI_API_KEY` environment variable only.
On mobile you may paste your own free key in the app; it stays on your
device.

## Run it

### Windows desktop (exe)

Download `LedgerPilot.exe` from the Releases page (tag `exe-v1.0.0`)
and double click it. No install needed. For live Gemini answers, set
the key first in PowerShell:

```powershell
$env:GEMINI_API_KEY = "your-free-gemini-key"
.\LedgerPilot.exe
```

Without a key it runs in clearly labelled offline demo mode. The exe
is unsigned, so Windows SmartScreen may ask you to confirm the first
time. Choose More info, then Run anyway.

### Android (APK)

Download `LedgerPilot.apk` from the Releases page (tag `apk-v1.0.0`)
and install it. This build is signed with a debug key, so Android may
ask you to allow installing from your browser or files the first time.
Paste your free Gemini key in the app for live answers, or use every
local tool offline in demo mode.

### Command line (Python 3, standard library only)

```bash
python desktop/cli.py "spent 42 on groceries"
python desktop/cli.py            # interactive, type help
```

### Mobile and web from source (Expo)

```bash
npm install
npm run web        # web
npm start          # then open in Expo Go for mobile
```

## Example session

Real output from a local run (full session in
`examples/trial-session.txt`):

```text
you> earned 3200 from salary
Logged income 1: $3,200.00 from salary. This month left: $3,200.00.

you> spent 86.40 on groceries
Logged expense 2: $86.40 on groceries (category groceries). groceries this month: $86.40 of $400.00 budget.

you> debt card 3000 at 22% paying 150 monthly
card: $3,000.00 at 22.0% APR paying $150.00 monthly clears in 26 month(s) (2 year(s), 2 month(s)), with about $771.43 total interest. Arithmetic on your numbers, not financial advice.

you> briefing
Daily money briefing for 2026-12-26
This month so far: income $3,200.00, spent $200.40, left $2,999.60.
Bill due in 6 day(s): rent $1,200.00 on 2027-01-01.
Bill due in 2 day(s): internet $90.00 on 2026-12-28.
Goal laptop: $250.00 of $5,000.00 saved.
Open reminders: 0. Open follow ups: 0.
```

## Tests

```bash
pip install pytest==8.3.4
python -m pytest tests/test_agent.py -q   # 27 passed
npm test                                  # 13 passed
npm run typecheck
npm run lint
```

## Tech

Python 3 standard library for the desktop agent and command line.
Expo and React Native with TypeScript for mobile and web, sharing the
same engine logic in `lib/engine.js`. Gemini governs general questions
through an environment key, with a clearly labelled offline demo mode
fallback. GitHub Actions builds the Windows exe with PyInstaller and
the Android APK with Expo prebuild.

## License

MIT License. Copyright (c) 2026 Aryanmouli Cherupalli
