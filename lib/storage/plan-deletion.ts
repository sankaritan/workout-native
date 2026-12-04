import type { CloudRecord } from "../cloud/model";

export type HistoryChoice = "keep" | "erase";

export class PlanDeletionChanged extends Error {
  constructor() {
    super("This plan changed. Review the updated details and confirm again.");
  }
}

function relatedRecords(rows: CloudRecord[], planId: number) {
  const plan = rows.find((row) => row.kind === "workoutPlans" && row.key === String(planId));
  if (!plan?.value) return null;
  const templates = rows.filter((row) => row.kind === "sessionTemplates" && row.value?.workout_plan_id === planId);
  const templateIds = new Set(templates.map((row) => row.value?.id));
  const exercises = rows.filter((row) => row.kind === "exerciseTemplates" && templateIds.has(row.value?.session_template_id));
  const workouts = rows.filter((row) => row.kind === "completedSessions" && row.value?.workout_plan_id === planId);
  const workoutIds = new Set(workouts.map((row) => row.value?.id));
  const sets = rows.filter((row) => row.kind === "sets" && workoutIds.has(row.value?.sessionId));
  return { plan, templates, exercises, workouts, sets };
}

function compareText(a: string, b: string) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function previewPlanDeletion(rows: CloudRecord[], planId: number) {
  const related = relatedRecords(rows, planId);
  if (!related) return null;
  const { plan, templates, exercises, workouts, sets } = related;
  const dates = workouts.flatMap((row) =>
    typeof row.value?.completed_at === "string" ? [row.value.completed_at] : [],
  ).sort((a, b) => Date.parse(a) - Date.parse(b));
  // Canonicalize to make the preview independent of record and field ordering.
  const fingerprint = JSON.stringify([plan, ...templates, ...exercises, ...workouts, ...sets]
    .sort((a, b) => compareText(a.kind, b.kind) || compareText(a.key, b.key))
    .map(({ kind, key, value }) => [kind, key, Object.entries(value ?? {}).sort(([a], [b]) => compareText(a, b))]));
  return {
    name: String(plan.value?.name ?? "Workout plan"), sessionCount: templates.length,
    completedCount: dates.length, firstCompleted: dates[0], lastCompleted: dates[dates.length - 1],
    fingerprint,
  };
}

export type PlanDeletionPreview = NonNullable<ReturnType<typeof previewPlanDeletion>>;

export async function cloudDeletionFingerprint(fingerprint: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fingerprint));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function applyPlanDeletion(rows: CloudRecord[], planId: number, history: HistoryChoice) {
  const related = relatedRecords(rows, planId);
  if (!related) throw new PlanDeletionChanged();
  const { plan, templates, exercises, workouts, sets } = related;
  const removed = new Set([plan, ...templates, ...exercises]);
  const names = new Map(templates.map((row) => [row.value?.id, row.value?.name]));
  const preservedNames = new Map<CloudRecord, string>();
  const removedWorkoutIds = new Set<unknown>();
  for (const workout of workouts) {
    if (history === "erase" || workout.value?.completed_at === null) {
      removed.add(workout);
      removedWorkoutIds.add(workout.value?.id);
    } else {
      const name = names.get(workout.value?.session_template_id);
      if (typeof name === "string" && name) preservedNames.set(workout, name);
    }
  }
  for (const set of sets) if (removedWorkoutIds.has(set.value?.sessionId)) removed.add(set);
  return rows.filter((row) => !removed.has(row)).map((row) => {
    const name = preservedNames.get(row);
    return name ? { ...row, value: { ...row.value, name } } : row;
  });
}
