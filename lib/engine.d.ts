export interface LedgerApproval {
  id: number; kind: string; title: string; risk: string;
  consequence: string; status: string; createdAt: string;
  snoozedUntil: string | null; note: string;
}
export interface LedgerTransaction {
  id: number; kind: string; amount: number; label: string;
  category: string; date: string;
}
export interface LedgerGoal {
  id: number; name: string; target: number; saved: number; by: string | null;
}
export interface LedgerBill {
  id: number; name: string; amount: number; day: number; paidFor: string | null;
}
export interface LedgerReminder { id: number; title: string; due: string; done: boolean }
export interface LedgerFollowUp { id: number; title: string; done: boolean; createdAt: string }
export interface LedgerState {
  preferences: Record<string, string>;
  transactions: LedgerTransaction[];
  budgets: Record<string, number>;
  goals: LedgerGoal[];
  bills: LedgerBill[];
  approvals: LedgerApproval[];
  reminders: LedgerReminder[];
  followUps: LedgerFollowUp[];
  counters: { transaction: number; goal: number; bill: number; approval: number; reminder: number; followUp: number };
}
export interface LedgerResult {
  state: LedgerState; tool: string; plan: string; reply: string;
  verified: boolean; mode: string;
}
export function blankState(): LedgerState;
export function handle(
  state: LedgerState,
  command: string,
  options?: { now?: Date | string; geminiAnswer?: string; mode?: string }
): LedgerResult;
export function briefing(state: LedgerState, now: Date): string;
export function categorize(text: string): string;
