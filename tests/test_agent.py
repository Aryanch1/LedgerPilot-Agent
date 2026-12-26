"""LedgerPilot Python engine tests. Author: Aryanmouli Cherupalli."""

import os
import sys
from datetime import datetime

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "desktop"))
from agent import blank_state, categorize, handle  # noqa: E402

NOW = datetime(2026, 12, 26, 9, 30)


def run(state, command, now=NOW):
    return handle(state, command, now=now)


def test_help_lists_money_commands():
    reply = run(blank_state(), "help")["reply"]
    assert "spent 42 on groceries" in reply
    assert "never moves money" in reply


def test_expense_categorizes_groceries():
    state = blank_state()
    result = run(state, "spent 42 on groceries")
    assert "category groceries" in result["reply"]
    assert state["transactions"][0]["amount"] == 42
    assert result["verified"]


def test_expense_categorizes_internet_as_utilities():
    assert categorize("internet") == "utilities"
    assert categorize("netflix") == "subscriptions"
    assert categorize("mystery thing") == "other"


def test_income_and_balance():
    state = blank_state()
    run(state, "earned 1200 from freelance")
    run(state, "spent 200 on rent")
    reply = run(state, "balance")["reply"]
    assert "$1,200.00" in reply
    assert "$1,000.00" in reply
    assert "savings rate 83%" in reply


def test_budget_warns_when_over():
    state = blank_state()
    run(state, "set budget groceries 100")
    run(state, "spent 60 on groceries")
    reply = run(state, "spent 55 on groceries")["reply"]
    assert "over budget" in reply
    budgets = run(state, "budgets")["reply"]
    assert "OVER" in budgets
    assert "$-15.00 left" in budgets or "-$15.00 left" in budgets


def test_breakdown_percentages():
    state = blank_state()
    run(state, "spent 75 on groceries")
    run(state, "spent 25 on coffee")
    reply = run(state, "breakdown")["reply"]
    assert "groceries: $75.00 (75%)" in reply
    assert "dining: $25.00 (25%)" in reply


def test_biggest_expense():
    state = blank_state()
    run(state, "spent 10 on coffee")
    run(state, "spent 900 on rent")
    assert "$900.00 on rent" in run(state, "biggest expense")["reply"]


def test_goal_with_deadline_monthly_figure():
    state = blank_state()
    reply = run(state, "save 5000 for laptop by 2027-06")["reply"]
    assert "per month" in reply
    assert "$833.33" in reply  # Dec 2026 to Jun 2027 is 6 months


def test_goal_add_and_duplicate_refusal():
    state = blank_state()
    run(state, "save 1000 for laptop")
    assert run(state, "save 500 for laptop")["verified"] is False
    reply = run(state, "add 250 to laptop goal")["reply"]
    assert "$250.00 of $1,000.00 (25%)" in reply


def test_goal_missing_is_honest():
    result = run(blank_state(), "add 50 to trip goal")
    assert result["verified"] is False
    assert "No goal named trip" in result["reply"]


def test_bill_next_due_and_paid_mark():
    state = blank_state()
    reply = run(state, "bill rent 1200 due day 1")["reply"]
    assert "Next due 2027-01-01" in reply
    assert "never pay bills" in reply
    paid = run(state, "paid bill rent")["reply"]
    assert "no money was moved" in paid
    assert "marked paid" in run(state, "bills")["reply"]


def test_bill_bad_day_refused():
    assert run(blank_state(), "bill x 10 due day 32")["verified"] is False


def test_debt_payoff_maths():
    reply = run(blank_state(), "debt card 3000 at 22% paying 150 monthly")["reply"]
    assert "clears in 26 month(s)" in reply
    assert "not financial advice" in reply


def test_debt_payment_below_interest_is_honest():
    reply = run(blank_state(), "debt card 10000 at 24% paying 100 monthly")["reply"]
    assert "does not cover" in reply
    assert "grow, not shrink" in reply


def test_compound_savings():
    reply = run(blank_state(), "if i save 200 monthly at 5% for 10 years")["reply"]
    assert "you put in $24,000.00" in reply
    assert "$31,0" in reply  # about $31,056


def test_split_with_tip():
    reply = run(blank_state(), "split 86 between 4 people tip 18%")["reply"]
    assert "$101.48" in reply
    assert "$25.37 each" in reply


def test_convert_uses_only_given_rate():
    reply = run(blank_state(), "convert 100 at rate 83.5")["reply"]
    assert "8,350.00" in reply
    assert "do not invent live exchange rates" in reply


def test_export_csv():
    state = blank_state()
    run(state, "spent 42 on groceries")
    reply = run(state, "export csv")["reply"]
    assert "date,kind,amount,label,category" in reply
    assert "2026-12-26,expense,42.00,groceries,groceries" in reply


def test_compare_last_month():
    state = blank_state()
    run(state, "spent 100 on groceries", now=datetime(2026, 11, 10, 9, 0))
    run(state, "spent 160 on groceries")
    reply = run(state, "compare this month with last month")["reply"]
    assert "$60.00 more spent" in reply


def test_memory_and_currency():
    state = blank_state()
    run(state, "remember my currency is Rs ")
    run(state, "spent 42 on groceries")
    assert "Rs42.00" in run(state, "transactions")["reply"]


def test_delete_all_needs_approval_then_verifies():
    state = blank_state()
    run(state, "spent 42 on groceries")
    asked = run(state, "delete all transactions")["reply"]
    assert "Approval 1 needed (risk high)" in asked
    assert len(state["transactions"]) == 1
    done = run(state, "approve 1")
    assert done["verified"]
    assert state["transactions"] == []


def test_reject_approval_changes_nothing():
    state = blank_state()
    run(state, "spent 42 on groceries")
    run(state, "delete all transactions")
    run(state, "reject 1")
    assert len(state["transactions"]) == 1


def test_approval_expires_after_48_hours():
    state = blank_state()
    run(state, "delete all transactions")
    later = datetime(2026, 12, 29, 10, 0)
    assert run(state, "approve 1", now=later)["verified"] is False


def test_reminder_and_follow_up():
    state = blank_state()
    reply = run(state, "remind me tomorrow at 9am to check the rent")["reply"]
    assert "2026-12-27 09:00" in reply
    run(state, "follow up on the refund")
    assert "the refund" in run(state, "follow ups")["reply"]
    run(state, "resolve follow up 1")
    assert "No open follow ups" in run(state, "follow ups")["reply"]


def test_briefing_flags_due_bill_and_budget():
    state = blank_state()
    run(state, "set budget groceries 50")
    run(state, "spent 60 on groceries")
    run(state, "bill internet 90 due day 28")
    reply = run(state, "briefing")["reply"]
    assert "Over budget: groceries" in reply
    assert "Bill due in 2 day(s): internet" in reply


def test_unknown_question_is_honest_demo(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    result = run(blank_state(), "what stock should i buy today")
    assert result["tool"] == "demo"
    assert "Offline demo mode" in result["reply"]
    assert result["verified"] is False


def test_gemini_answer_passthrough():
    result = handle(blank_state(), "explain interest", now=NOW,
                    gemini_answer="Interest is rent on money.")
    assert result["mode"] == "live"
    assert "rent on money" in result["reply"]
