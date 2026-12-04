import type { HistoryChoice } from "../storage/plan-deletion";

export const entityKinds = [
  "exercises", "workoutPlans", "sessionTemplates", "exerciseTemplates", "completedSessions",
] as const;
export type EntityKind = typeof entityKinds[number];
export type CloudKind = EntityKind | "sets" | "preferences" | "deletedPlans";
export type CloudValue = Record<string, unknown>;
export type CloudRecord = { kind: CloudKind; key: string; value: CloudValue | null };

export interface LoggedSet {
  sessionId: number;
  exerciseId: number;
  setNumber: number;
  weight: number | null;
  reps: number | null;
  isCompleted: boolean;
  isWarmup?: boolean;
  completedAt?: string;
  unit?: "kg" | "lbs";
}

export type Operation =
  | { id: string; changes: CloudRecord[] }
  | { id: string; deletePlan: { planId: number; history: HistoryChoice; fingerprint: string } }
  | { id: string; start: { planId: number; templateId?: number; exerciseId?: number } };

export function recordKey(record: CloudRecord) {
  return `${record.kind}/${record.key}`;
}

export class InvalidChange extends Error {}

export function applyChanges(records: CloudRecord[], changes: CloudRecord[]): CloudRecord[] {
  const next = new Map(records.map((row) => [recordKey(row), row]));
  for (let row of changes) {
    const old = next.get(recordKey(row));
    const sessionKey = row.kind === "sets" ? row.key.split(":")[0] : row.key;
    if (row.kind === "sets" || row.kind === "completedSessions") {
      const session = next.get(`completedSessions/${sessionKey}`);
      if (!session?.value || session.value.completed_at !== null) {
        throw new InvalidChange("Workout is closed");
      }
      if (row.kind === "completedSessions" && row.value) {
        for (const [key, set] of next) {
          if (set.kind === "sets" && set.key.startsWith(`${sessionKey}:`) && !set.value?.isCompleted) next.delete(key);
        }
        if (typeof row.value.completed_at !== "string") throw new InvalidChange("Invalid finish");
        row = { ...row, value: { ...session.value, completed_at: row.value.completed_at } };
      }
      if (row.kind === "completedSessions" && !row.value) {
        for (const [key, value] of next) {
          if (value.kind === "sets" && value.key.startsWith(`${sessionKey}:`)) next.delete(key);
        }
      }
    }
    if (row.value && (
      (row.kind === "workoutPlans" && next.has(`deletedPlans/${row.key}`)) ||
      (row.kind === "sessionTemplates" && !next.has(`workoutPlans/${row.value.workout_plan_id}`)) ||
      (row.kind === "exerciseTemplates" && !next.has(`sessionTemplates/${row.value.session_template_id}`))
    )) throw new InvalidChange("Workout plan was deleted");
    if (row.value) next.set(recordKey(row), row);
    else if (old) next.delete(recordKey(row));
  }
  return [...next.values()];
}
