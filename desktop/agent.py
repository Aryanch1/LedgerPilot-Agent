"""LedgerPilot Agent engine. Author: Aryanmouli Cherupalli. MIT License.

A Jarvis like money helper assistant. Plain language commands in, a
clear plan, real tools, and a verified report back. Expense and income
logging with automatic categories, monthly budgets with over budget
warnings, savings goals with a needed per month figure, recurring
bills with due soon warnings, debt payoff maths, compound savings
maths, bill splitting with tip, category breakdowns, month comparison,
CSV export text, preference memory, an approval inbox for destructive
steps, reminders, follow ups and a daily briefing.

Gemini governs general questions when GEMINI_API_KEY is set in the
environment. With no working key the agent runs in clearly labelled
offline demo mode and every local tool still works. The key is never
stored in code or state. LedgerPilot never moves money, never pays a
bill, and never gives personal financial advice; it does arithmetic on
numbers the user gives it and says so plainly.
"""

import json
import math
import os
import re
import urllib.request
from datetime import datetime, timedelta

APPROVAL_TTL_HOURS = 48
CATEGORY_WORDS = [
    ("groceries", "grocery groceries supermarket milk bread vegetables fruit market"),
    ("dining", "restaurant cafe coffee lunch dinner pizza burger takeout delivery"),
    ("transport", "uber lyft taxi bus train metro gas fuel parking toll flight"),
    ("housing", "rent mortgage landlord apartment"),
    ("utilities", "electric electricity water internet wifi phone utility"),
    ("subscriptions", "netflix spotify subscription youtube prime hulu gym membership"),
    ("health", "pharmacy doctor dentist medicine hospital clinic"),
    ("shopping", "amazon clothes shoes shopping laptop gadget store"),
    ("education", "course book tuition class exam school"),
    ("fun", "movie game concert ticket travel hotel vacation"),
]
HELP = """LedgerPilot commands (plain words work):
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
LedgerPilot never moves money or pays bills. Anything else goes to Gemini when a key is set, otherwise offline demo mode says so plainly."""


def blank_state():
    return {"preferences": {}, "transactions": [], "budgets": {}, "goals": [],
            "bills": [], "approvals": [], "reminders": [], "followUps": [],
            "counters": {"transaction": 0, "goal": 0, "bill": 0,
                         "approval": 0, "reminder": 0, "followUp": 0}}


def load_state(path):
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
        state = blank_state()
        state.update(data)
        return state
    except (OSError, ValueError):
        return blank_state()


def save_state(path, state):
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(state, handle, indent=2)


def money(state, amount):
    symbol = state.get("preferences", {}).get("currency", "$")
    sign = "-" if amount < 0 else ""
    return f"{sign}{symbol}{abs(amount):,.2f}"


def categorize(text):
    low = text.lower()
    for name, words in CATEGORY_WORDS:
        if any(re.search(rf"\b{re.escape(w)}\b", low) for w in words.split()):
            return name
    return "other"


def month_key(when):
    return when.strftime("%Y-%m")


def month_totals(state, key):
    income = sum(t["amount"] for t in state["transactions"]
                 if t["kind"] == "income" and t["date"][:7] == key)
    spent = sum(t["amount"] for t in state["transactions"]
                if t["kind"] == "expense" and t["date"][:7] == key)
    return income, spent


def next_due(day, now):
    year, month = now.year, now.month
    due = now
    for _ in range(3):
        due = datetime(year, month, min(day, 28), 9, 0)
        if due.date() >= now.date():
            return due
        month += 1
        if month > 12:
            month, year = 1, year + 1
    return due


def expire_approvals(state, now):
    for item in state["approvals"]:
        if item["status"] == "pending":
            created = datetime.fromisoformat(item["createdAt"])
            if now - created > timedelta(hours=APPROVAL_TTL_HOURS):
                item["status"] = "expired"


def add_approval(state, kind, title, risk, consequence, now):
    state["counters"]["approval"] += 1
    item = {"id": state["counters"]["approval"], "kind": kind, "title": title,
            "risk": risk, "consequence": consequence, "status": "pending",
            "createdAt": now.isoformat(), "snoozedUntil": None, "note": ""}
    state["approvals"].append(item)
    return item


def briefing(state, now):
    income, spent = month_totals(state, month_key(now))
    lines = [f"Daily money briefing for {now.date().isoformat()}",
             f"This month so far: income {money(state, income)}, "
             f"spent {money(state, spent)}, left {money(state, income - spent)}."]
    for category, limit in sorted(state["budgets"].items()):
        used = sum(t["amount"] for t in state["transactions"]
                   if t["kind"] == "expense" and t["category"] == category
                   and t["date"][:7] == month_key(now))
        if used >= limit and limit:
            lines.append(f"Over budget: {category} {money(state, used)} of "
                         f"{money(state, limit)}.")
        elif limit and used / limit >= 0.8:
            lines.append(f"Near budget: {category} {money(state, used)} of "
                         f"{money(state, limit)}.")
    for bill in state["bills"]:
        due = next_due(bill["day"], now)
        days = (due.date() - now.date()).days
        if days <= 7 and bill.get("paidFor") != due.strftime("%Y-%m"):
            lines.append(f"Bill due in {days} day(s): {bill['name']} "
                         f"{money(state, bill['amount'])} on {due.date().isoformat()}.")
    for goal in state["goals"]:
        if goal["saved"] < goal["target"]:
            lines.append(f"Goal {goal['name']}: {money(state, goal['saved'])} of "
                         f"{money(state, goal['target'])} saved.")
    open_reminders = [r for r in state["reminders"] if not r["done"]]
    open_follow = [f for f in state["followUps"] if not f["done"]]
    lines.append(f"Open reminders: {len(open_reminders)}. "
                 f"Open follow ups: {len(open_follow)}.")
    return "\n".join(lines)


def gemini_reply(question, preferences):
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not key:
        return None
    prompt = ("You are LedgerPilot, a money helper assistant built by "
              "Aryanmouli Cherupalli. Explain money concepts in plain words, "
              "show the arithmetic, never invent live prices or rates, never "
              "give personal financial advice, and say clearly when you are "
              f"unsure. User preferences: {json.dumps(preferences)}.\n\nUser: "
              + question)
    body = json.dumps({"contents": [{"parts": [{"text": prompt}]}]}).encode()
    request = urllib.request.Request(
        "https://generativelanguage.googleapis.com/v1beta/models/"
        "gemini-2.5-flash:generateContent", data=body,
        headers={"Content-Type": "application/json", "x-goog-api-key": key})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            payload = json.loads(response.read().decode())
        return payload["candidates"][0]["content"]["parts"][0]["text"]
    except Exception:
        return None


def result(state, tool, plan, reply, verified=True, mode="demo"):
    return {"state": state, "tool": tool, "plan": plan, "reply": reply,
            "verified": verified, "mode": mode}


def handle(state, command, now=None, gemini_answer=None, mode=None):
    now = now or datetime.now()
    if isinstance(now, str):
        now = datetime.fromisoformat(now)
    text = (command or "").strip()
    low = text.lower()
    expire_approvals(state, now)

    if low in ("help", "commands", "?"):
        return result(state, "help", "show the command list", HELP)

    if low in ("briefing", "daily briefing", "money briefing"):
        return result(state, "briefing", "sum this month, budgets, bills, goals",
                      briefing(state, now))

    match = re.match(r"remember my (\w+) is (.+)$", text, re.IGNORECASE)
    if match:
        key, value = match.group(1).lower(), match.group(2).strip()
        if key == "payday":
            value = re.sub(r"^day\s+", "", value)
        state["preferences"][key] = value
        verified = state["preferences"].get(key) == value
        return result(state, "remember", f"store preference {key}",
                      f"Remembered: your {key} is {value}.", verified)

    if low in ("what do you remember", "memory", "preferences"):
        if not state["preferences"]:
            return result(state, "memory", "read preference memory",
                          "I remember nothing yet. Try: remember my currency is $")
        lines = [f"- {k}: {v}" for k, v in sorted(state["preferences"].items())]
        return result(state, "memory", "read preference memory",
                      "What I remember:\n" + "\n".join(lines))

    if low in ("forget memory", "clear memory"):
        item = add_approval(state, "clear_memory", "Clear preference memory",
                            "medium",
                            "All remembered preferences are removed. "
                            "Transactions, budgets and goals stay.", now)
        return result(state, "approval", "ask before clearing memory",
                      f"Approval {item['id']} needed (risk {item['risk']}): "
                      f"{item['consequence']} Say approve {item['id']} or "
                      f"reject {item['id']}.")

    if low in ("delete all transactions", "clear transactions"):
        item = add_approval(state, "delete_transactions",
                            "Delete all transactions", "high",
                            f"All {len(state['transactions'])} logged "
                            "transactions are removed for good. Budgets, "
                            "goals and bills stay.", now)
        return result(state, "approval", "ask before deleting transactions",
                      f"Approval {item['id']} needed (risk {item['risk']}): "
                      f"{item['consequence']} Say approve {item['id']} or "
                      f"reject {item['id']}.")

    if low == "approvals":
        pending = [a for a in state["approvals"] if a["status"] == "pending"]
        if not pending:
            return result(state, "approvals", "list approval inbox",
                          "Approval inbox is empty.")
        lines = [f"{a['id']}. [{a['risk']} risk] {a['title']} - "
                 f"{a['consequence']}" for a in pending]
        return result(state, "approvals", "list approval inbox",
                      "Waiting for your yes:\n" + "\n".join(lines))

    match = re.match(r"(approve|reject|snooze) (\d+)$", low)
    if match:
        action, ident = match.group(1), int(match.group(2))
        item = next((a for a in state["approvals"] if a["id"] == ident), None)
        if not item or item["status"] != "pending":
            return result(state, "approval", "find the approval",
                          f"No pending approval {ident}.", False)
        if action == "snooze":
            item["snoozedUntil"] = (now + timedelta(hours=24)).isoformat()
            return result(state, "approval", "snooze the request",
                          f"Snoozed approval {ident} for 24 hours. "
                          "Nothing was changed.")
        if action == "reject":
            item["status"] = "rejected"
            return result(state, "approval", "reject the request",
                          f"Rejected approval {ident}. Nothing was changed.")
        item["status"] = "approved"
        if item["kind"] == "delete_transactions":
            count = len(state["transactions"])
            state["transactions"] = []
            return result(state, "approval", "delete after approval",
                          f"Approved. Deleted {count} transactions. "
                          "Verified: the log is now empty.",
                          len(state["transactions"]) == 0)
        if item["kind"] == "clear_memory":
            state["preferences"] = {}
            return result(state, "approval", "clear memory after approval",
                          "Approved. Preference memory cleared. "
                          "Verified: nothing is remembered now.",
                          state["preferences"] == {})
        return result(state, "approval", "approve the request",
                      f"Approved {ident}.")

    match = re.match(r"edit approval (\d+):\s*(.+)$", low)
    if match:
        item = next((a for a in state["approvals"]
                     if a["id"] == int(match.group(1))), None)
        if not item:
            return result(state, "approval", "find the approval",
                          "No such approval.", False)
        item["note"] = match.group(2).strip()
        return result(state, "approval", "add a note to the request",
                      f"Approval {item['id']} note saved: {item['note']}")

    match = re.match(
        r"(?:spent|paid|bought)\s+\$?([\d,]+(?:\.\d+)?)\s+(?:on|for)\s+(.+)$", low)
    if match:
        amount = float(match.group(1).replace(",", ""))
        label = match.group(2).strip()
        category = categorize(label)
        state["counters"]["transaction"] += 1
        entry = {"id": state["counters"]["transaction"], "kind": "expense",
                 "amount": amount, "label": label, "category": category,
                 "date": now.date().isoformat()}
        state["transactions"].append(entry)
        reply = (f"Logged expense {entry['id']}: {money(state, amount)} on "
                 f"{label} (category {category}).")
        limit = state["budgets"].get(category)
        if limit:
            used = sum(t["amount"] for t in state["transactions"]
                       if t["kind"] == "expense" and t["category"] == category
                       and t["date"][:7] == month_key(now))
            reply += (f" {category} this month: {money(state, used)} of "
                      f"{money(state, limit)} budget"
                      + (" - over budget." if used > limit else "."))
        verified = state["transactions"][-1]["id"] == entry["id"]
        return result(state, "expense", "log the expense and check its budget",
                      reply, verified)

    match = re.match(
        r"(?:earned|received|got paid|income)\s+\$?([\d,]+(?:\.\d+)?)"
        r"(?:\s+from\s+(.+))?$", low)
    if match:
        amount = float(match.group(1).replace(",", ""))
        label = (match.group(2) or "income").strip()
        state["counters"]["transaction"] += 1
        entry = {"id": state["counters"]["transaction"], "kind": "income",
                 "amount": amount, "label": label, "category": "income",
                 "date": now.date().isoformat()}
        state["transactions"].append(entry)
        income, spent = month_totals(state, month_key(now))
        return result(state, "income", "log the income",
                      f"Logged income {entry['id']}: {money(state, amount)} "
                      f"from {label}. This month left: "
                      f"{money(state, income - spent)}.",
                      state["transactions"][-1]["id"] == entry["id"])

    if low in ("transactions", "history", "log"):
        if not state["transactions"]:
            return result(state, "transactions", "read the log",
                          "No transactions logged yet. Try: spent 42 on groceries")
        lines = [f"{t['id']}. {t['date']} {t['kind']} "
                 f"{money(state, t['amount'])} {t['label']} ({t['category']})"
                 for t in state["transactions"][-15:]]
        return result(state, "transactions", "read the log",
                      "Latest transactions:\n" + "\n".join(lines))

    if low in ("balance", "summary", "how much is left"):
        income, spent = month_totals(state, month_key(now))
        all_income = sum(t["amount"] for t in state["transactions"]
                         if t["kind"] == "income")
        all_spent = sum(t["amount"] for t in state["transactions"]
                        if t["kind"] == "expense")
        rate = (100 * (income - spent) / income) if income else 0
        return result(state, "summary", "sum income and spending",
                      f"This month: income {money(state, income)}, spent "
                      f"{money(state, spent)}, left {money(state, income - spent)} "
                      f"(savings rate {rate:.0f}%).\n"
                      f"All time logged: income {money(state, all_income)}, "
                      f"spent {money(state, all_spent)}, left "
                      f"{money(state, all_income - all_spent)}.")

    if low in ("breakdown", "categories", "where did my money go"):
        totals = {}
        for t in state["transactions"]:
            if t["kind"] == "expense" and t["date"][:7] == month_key(now):
                totals[t["category"]] = totals.get(t["category"], 0) + t["amount"]
        if not totals:
            return result(state, "breakdown", "group spending by category",
                          "No spending logged this month yet.")
        total = sum(totals.values())
        lines = [f"- {name}: {money(state, value)} "
                 f"({100 * value / total:.0f}%)"
                 for name, value in sorted(totals.items(),
                                           key=lambda kv: -kv[1])]
        return result(state, "breakdown", "group spending by category",
                      f"Spending this month by category (total "
                      f"{money(state, total)}):\n" + "\n".join(lines))

    if low in ("biggest expense", "largest expense"):
        expenses = [t for t in state["transactions"] if t["kind"] == "expense"]
        if not expenses:
            return result(state, "biggest", "find the largest expense",
                          "No expenses logged yet.")
        top = max(expenses, key=lambda t: t["amount"])
        return result(state, "biggest", "find the largest expense",
                      f"Biggest expense: {money(state, top['amount'])} on "
                      f"{top['label']} ({top['category']}, {top['date']}).")

    if "compare" in low and "last month" in low:
        last = (now.replace(day=1) - timedelta(days=1))
        cur_income, cur_spent = month_totals(state, month_key(now))
        old_income, old_spent = month_totals(state, month_key(last))
        change = cur_spent - old_spent
        word = "more" if change > 0 else "less" if change < 0 else "the same"
        return result(state, "compare", "compare two months",
                      f"This month spent {money(state, cur_spent)} "
                      f"(income {money(state, cur_income)}). Last month spent "
                      f"{money(state, old_spent)} (income "
                      f"{money(state, old_income)}). That is "
                      f"{money(state, abs(change))} {word} spent.")

    match = re.match(r"set budget (\w+) \$?([\d,]+(?:\.\d+)?)$", low)
    if match:
        category, limit = match.group(1), float(match.group(2).replace(",", ""))
        state["budgets"][category] = limit
        return result(state, "budget", "store the monthly budget",
                      f"Budget set: {category} {money(state, limit)} per month.",
                      state["budgets"].get(category) == limit)

    if low == "budgets":
        if not state["budgets"]:
            return result(state, "budgets", "read budgets",
                          "No budgets yet. Try: set budget groceries 400")
        lines = []
        for category, limit in sorted(state["budgets"].items()):
            used = sum(t["amount"] for t in state["transactions"]
                       if t["kind"] == "expense" and t["category"] == category
                       and t["date"][:7] == month_key(now))
            pct = 100 * used / limit if limit else 0
            flag = " OVER" if used > limit else ""
            lines.append(f"- {category}: {money(state, used)} of "
                         f"{money(state, limit)} ({pct:.0f}%), "
                         f"{money(state, limit - used)} left{flag}")
        return result(state, "budgets", "compare spending with budgets",
                      "Budgets this month:\n" + "\n".join(lines))

    match = re.match(
        r"save \$?([\d,]+(?:\.\d+)?) for (.+?)(?: by (\d{4}-\d{2}))?$", low)
    if match:
        target = float(match.group(1).replace(",", ""))
        name = match.group(2).strip()
        if any(g["name"] == name for g in state["goals"]):
            return result(state, "goal", "check for a duplicate goal",
                          f"A goal named {name} already exists. "
                          "Add to it instead.", False)
        state["counters"]["goal"] += 1
        goal = {"id": state["counters"]["goal"], "name": name,
                "target": target, "saved": 0.0, "by": match.group(3)}
        state["goals"].append(goal)
        reply = f"Goal saved: {money(state, target)} for {name}."
        if goal["by"]:
            year, month = map(int, goal["by"].split("-"))
            months = max(1, (year - now.year) * 12 + month - now.month)
            reply += (f" By {goal['by']} that is about "
                      f"{money(state, target / months)} per month "
                      f"for {months} month(s).")
        return result(state, "goal", "store the savings goal", reply,
                      state["goals"][-1]["name"] == name)

    match = re.match(r"add \$?([\d,]+(?:\.\d+)?) to (.+?) goal$", low)
    if match:
        amount = float(match.group(1).replace(",", ""))
        name = match.group(2).strip()
        goal = next((g for g in state["goals"] if g["name"] == name), None)
        if not goal:
            return result(state, "goal", "find the goal",
                          f"No goal named {name}. Create it first with: "
                          f"save 1000 for {name}", False)
        goal["saved"] += amount
        pct = 100 * goal["saved"] / goal["target"] if goal["target"] else 0
        done = " Goal reached." if goal["saved"] >= goal["target"] else ""
        return result(state, "goal", "add to the goal and verify",
                      f"{name}: {money(state, goal['saved'])} of "
                      f"{money(state, goal['target'])} ({pct:.0f}%).{done}",
                      goal["saved"] >= amount)

    if low == "goals":
        if not state["goals"]:
            return result(state, "goals", "read goals",
                          "No savings goals yet. Try: save 5000 for laptop by 2027-06")
        lines = []
        for goal in state["goals"]:
            pct = 100 * goal["saved"] / goal["target"] if goal["target"] else 0
            lines.append(f"- {goal['name']}: {money(state, goal['saved'])} of "
                         f"{money(state, goal['target'])} ({pct:.0f}%)"
                         + (f", by {goal['by']}" if goal.get("by") else ""))
        return result(state, "goals", "read goals",
                      "Savings goals:\n" + "\n".join(lines))

    match = re.match(r"bill (.+?) \$?([\d,]+(?:\.\d+)?) due day (\d{1,2})$", low)
    if match:
        name = match.group(1).strip()
        amount = float(match.group(2).replace(",", ""))
        day = int(match.group(3))
        if not 1 <= day <= 31:
            return result(state, "bill", "check the due day",
                          "Due day must be between 1 and 31.", False)
        existing = next((b for b in state["bills"] if b["name"] == name), None)
        if existing:
            existing.update({"amount": amount, "day": day})
            bill = existing
        else:
            state["counters"]["bill"] += 1
            bill = {"id": state["counters"]["bill"], "name": name,
                    "amount": amount, "day": day, "paidFor": None}
            state["bills"].append(bill)
        due = next_due(day, now)
        return result(state, "bill", "store the recurring bill",
                      f"Bill saved: {name} {money(state, amount)} due day "
                      f"{day}. Next due {due.date().isoformat()}. "
                      "I only remind you; I never pay bills.")

    if low == "bills":
        if not state["bills"]:
            return result(state, "bills", "read bills",
                          "No bills yet. Try: bill rent 1200 due day 1")
        lines = []
        for bill in state["bills"]:
            due = next_due(bill["day"], now)
            paid = bill.get("paidFor") == due.strftime("%Y-%m")
            lines.append(f"- {bill['name']}: {money(state, bill['amount'])} "
                         f"due {due.date().isoformat()}"
                         + (" (marked paid)" if paid else ""))
        total = sum(b["amount"] for b in state["bills"])
        return result(state, "bills", "read bills and next due dates",
                      "Recurring bills:\n" + "\n".join(lines)
                      + f"\nTotal per month: {money(state, total)}.")

    match = re.match(r"paid bill (.+)$", low)
    if match:
        name = match.group(1).strip()
        bill = next((b for b in state["bills"] if b["name"] == name), None)
        if not bill:
            return result(state, "bill", "find the bill",
                          f"No bill named {name}.", False)
        due = next_due(bill["day"], now)
        bill["paidFor"] = due.strftime("%Y-%m")
        return result(state, "bill", "mark the bill paid and log it",
                      f"Marked {name} paid for {bill['paidFor']}. "
                      "That records your word only; no money was moved.",
                      bill["paidFor"] == due.strftime("%Y-%m"))

    match = re.match(
        r"debt (.+?) \$?([\d,]+(?:\.\d+)?) at ([\d.]+)% paying "
        r"\$?([\d,]+(?:\.\d+)?) monthly$", low)
    if match:
        name = match.group(1).strip()
        balance = float(match.group(2).replace(",", ""))
        apr = float(match.group(3))
        payment = float(match.group(4).replace(",", ""))
        monthly_rate = apr / 100 / 12
        first_interest = balance * monthly_rate
        if payment <= first_interest:
            return result(state, "debt", "run the payoff maths",
                          f"Honest answer: {money(state, payment)} a month "
                          f"does not cover the first month interest of about "
                          f"{money(state, first_interest)} on {name}, so the "
                          "balance would grow, not shrink. A higher payment "
                          "is needed before a payoff date exists.")
        months = 0
        total_interest = 0.0
        remaining = balance
        while remaining > 0 and months < 1200:
            interest = remaining * monthly_rate
            total_interest += interest
            remaining = remaining + interest - payment
            months += 1
        years, extra = divmod(months, 12)
        return result(state, "debt", "run the payoff maths",
                      f"{name}: {money(state, balance)} at {apr}% APR paying "
                      f"{money(state, payment)} monthly clears in {months} "
                      f"month(s) ({years} year(s), {extra} month(s)), with "
                      f"about {money(state, total_interest)} total interest. "
                      "Arithmetic on your numbers, not financial advice.")

    match = re.match(
        r"if i save \$?([\d,]+(?:\.\d+)?) monthly at ([\d.]+)% for "
        r"([\d.]+) years?$", low)
    if match:
        monthly = float(match.group(1).replace(",", ""))
        rate = float(match.group(2)) / 100 / 12
        months = int(float(match.group(3)) * 12)
        if rate == 0:
            future = monthly * months
        else:
            future = monthly * ((math.pow(1 + rate, months) - 1) / rate)
        paid_in = monthly * months
        return result(state, "compound", "run compound savings maths",
                      f"Saving {money(state, monthly)} monthly at "
                      f"{match.group(2)}% for {months} months: you put in "
                      f"{money(state, paid_in)} and the maths gives about "
                      f"{money(state, future)} (about "
                      f"{money(state, future - paid_in)} growth). "
                      "A projection, not a promise.")

    match = re.match(
        r"split \$?([\d,]+(?:\.\d+)?) between (\d+) people"
        r"(?: tip ([\d.]+)%)?$", low)
    if match:
        total = float(match.group(1).replace(",", ""))
        people = int(match.group(2))
        tip_pct = float(match.group(3) or 0)
        if people < 1:
            return result(state, "split", "check the headcount",
                          "Split needs at least 1 person.", False)
        grand = total * (1 + tip_pct / 100)
        return result(state, "split", "split the bill with tip",
                      f"{money(state, total)} plus {tip_pct:.0f}% tip is "
                      f"{money(state, grand)}. Between {people} people that "
                      f"is {money(state, grand / people)} each.")

    match = re.match(r"convert \$?([\d,]+(?:\.\d+)?) at rate ([\d.]+)$", low)
    if match:
        amount = float(match.group(1).replace(",", ""))
        rate = float(match.group(2))
        return result(state, "convert", "convert with your rate",
                      f"{amount:,.2f} at your rate {rate} is "
                      f"{amount * rate:,.2f}. I used only the rate you gave; "
                      "I do not invent live exchange rates.")

    if low in ("export csv", "export"):
        rows = ["date,kind,amount,label,category"]
        for t in state["transactions"]:
            label = t["label"].replace(",", " ")
            rows.append(f"{t['date']},{t['kind']},{t['amount']:.2f},"
                        f"{label},{t['category']}")
        return result(state, "export", "build CSV from the log",
                      "CSV export (copy it into a .csv file):\n"
                      + "\n".join(rows))

    match = re.match(
        r"remind me (tomorrow|today)(?: at (\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?"
        r" to (.+)$", low)
    if match:
        day = now + timedelta(days=1 if match.group(1) == "tomorrow" else 0)
        hour = int(match.group(2) or 9)
        minute = int(match.group(3) or 0)
        if match.group(4) == "pm" and hour < 12:
            hour += 12
        if match.group(4) == "am" and hour == 12:
            hour = 0
        due = day.replace(hour=hour, minute=minute, second=0, microsecond=0)
        state["counters"]["reminder"] += 1
        item = {"id": state["counters"]["reminder"],
                "title": match.group(5).strip(), "due": due.isoformat(),
                "done": False}
        state["reminders"].append(item)
        return result(state, "reminder", "store the reminder",
                      f"Reminder {item['id']}: {item['title']} at "
                      f"{due.strftime('%Y-%m-%d %H:%M')}.",
                      state["reminders"][-1]["id"] == item["id"])

    if low == "reminders":
        open_items = [r for r in state["reminders"] if not r["done"]]
        if not open_items:
            return result(state, "reminders", "read reminders",
                          "No open reminders.")
        return result(state, "reminders", "read reminders",
                      "Open reminders:\n" + "\n".join(
                          f"{r['id']}. {r['title']} at {r['due'][:16]}"
                          for r in open_items))

    match = re.match(r"done reminder (\d+)$", low)
    if match:
        item = next((r for r in state["reminders"]
                     if r["id"] == int(match.group(1))), None)
        if not item:
            return result(state, "reminder", "find the reminder",
                          "No such reminder.", False)
        item["done"] = True
        return result(state, "reminder", "close the reminder",
                      f"Reminder {item['id']} done: {item['title']}.",
                      item["done"])

    match = re.match(r"follow up on (.+)$", low)
    if match:
        state["counters"]["followUp"] += 1
        item = {"id": state["counters"]["followUp"],
                "title": match.group(1).strip(), "done": False,
                "createdAt": now.isoformat()}
        state["followUps"].append(item)
        return result(state, "followup", "track the open thread",
                      f"Follow up {item['id']} tracked: {item['title']}. "
                      "It stays open until you resolve it.",
                      state["followUps"][-1]["id"] == item["id"])

    if low in ("follow ups", "followups"):
        open_items = [f for f in state["followUps"] if not f["done"]]
        if not open_items:
            return result(state, "followup", "read follow ups",
                          "No open follow ups.")
        return result(state, "followup", "read follow ups",
                      "Open follow ups:\n" + "\n".join(
                          f"{f['id']}. {f['title']}" for f in open_items))

    match = re.match(r"resolve follow up (\d+)$", low)
    if match:
        item = next((f for f in state["followUps"]
                     if f["id"] == int(match.group(1))), None)
        if not item:
            return result(state, "followup", "find the follow up",
                          "No such follow up.", False)
        item["done"] = True
        return result(state, "followup", "close the follow up",
                      f"Follow up {item['id']} resolved: {item['title']}.",
                      item["done"])

    if gemini_answer:
        return result(state, "gemini", "ask Gemini, local tools checked first",
                      gemini_answer, True, "live")
    live = gemini_reply(text, state["preferences"])
    if live:
        return result(state, "gemini", "ask Gemini, local tools checked first",
                      live, True, "live")
    return result(state, "demo", "no local tool matched, no working key",
                  "Offline demo mode: no working Gemini key, so I will not "
                  "invent an answer. Every local money tool still works. "
                  "Type help for commands.", False, mode or "demo")
