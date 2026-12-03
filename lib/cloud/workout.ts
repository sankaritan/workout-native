import { useEffect } from "react";
import { weightInUnit } from "./units";
import type { SetData } from "@/components/SetTracker";
import { getCloudPreferences, getLoggedSets } from "@/lib/storage/storage";
import { getCloudAccount, queueChanges, useCloudSnapshotRevision } from "./client";

export function loadWorkoutSets(sessionId: number, exerciseId?: number) {
  const to = getCloudPreferences().unit_preference;
  return getLoggedSets(sessionId).filter((set) => exerciseId === undefined || set.exerciseId === exerciseId)
    .map((set) => ({ ...set, weight: set.weight === null ? null : weightInUnit(set.weight, set.unit, to) }));
}

export function saveWorkoutSet(sessionId: number, exerciseId: number, set: SetData) {
  const { weightText: _weightText, ...values } = set;
  queueChanges([{
    kind: "sets", key: `${sessionId}:${exerciseId}:${set.setNumber}`,
    value: {
      ...values, sessionId, exerciseId, isWarmup: set.isWarmup ?? false,
      unit: getCloudPreferences().unit_preference,
    },
  }]);
}

/** Refresh pulled edits once the current input is no longer being edited. */
export function useWorkoutRefresh(refresh: () => void) {
  const revision = useCloudSnapshotRevision();
  useEffect(() => {
    if (!getCloudAccount()) return;
    const input = document.activeElement;
    if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) {
      const onBlur = () => { refresh(); };
      input.addEventListener("blur", onBlur, { once: true });
      return () => input.removeEventListener("blur", onBlur);
    }
    refresh();
  }, [refresh, revision]);
}

export function closeWorkout(sessionId: number, discard = false) {
  queueChanges([{
    kind: "completedSessions", key: String(sessionId),
    value: discard ? null : { id: sessionId, completed_at: new Date().toISOString() },
  }]);
}
