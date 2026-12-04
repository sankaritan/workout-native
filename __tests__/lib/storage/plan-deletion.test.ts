import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  deleteWorkoutPlan, getAllStorageData, getPlanDeletionPreview, initStorage,
  insertCompletedSession, insertCompletedSet, insertExerciseTemplate,
  insertSessionTemplate, insertWorkoutPlan, replaceAllStorageData, resetStorage,
} from "@/lib/storage/storage";

const timestamp = "2026-01-01T12:00:00Z";

function makePlan() {
  return insertWorkoutPlan({
    name: "Practice", description: null, weekly_frequency: 1, duration_weeks: 4,
    estimated_duration_minutes: 30, focus: "Balanced", equipment_used: [],
    created_at: timestamp, is_active: true,
  });
}

function makeWorkout(planId: number, templateId: number, finished: boolean) {
  const id = insertCompletedSession({
    workout_plan_id: planId, session_template_id: templateId, started_at: timestamp,
    completed_at: finished ? timestamp : null, notes: null,
    session_type: templateId === -1 ? "single" : "plan",
  });
  insertCompletedSet({
    completed_session_id: id, exercise_id: 1, set_number: 1, reps: 5,
    weight: 10, is_warmup: false, completed_at: timestamp,
  });
  return id;
}

beforeEach(async () => {
  await initStorage();
  await resetStorage();
});

test.each(["keep", "erase"] as const)("deletes one plan with history choice %s", async (history) => {
  const planId = makePlan();
  const otherId = makePlan();
  const templateId = insertSessionTemplate({
    workout_plan_id: planId, sequence_order: 1, name: "Leg day",
    target_muscle_groups: "[]", estimated_duration_minutes: 30,
  });
  insertExerciseTemplate({
    session_template_id: templateId, exercise_id: 1, exercise_order: 1,
    sets: 3, reps: 5, is_warmup: false,
  });
  const scheduled = makeWorkout(planId, templateId, true);
  const quick = makeWorkout(planId, -1, true);
  makeWorkout(planId, templateId, false);
  insertCompletedSession({
    workout_plan_id: planId, session_template_id: -1, started_at: timestamp,
    completed_at: null, notes: null, session_type: "single",
  });
  const unrelated = makeWorkout(otherId, -1, true);

  const preview = await getPlanDeletionPreview(planId);
  expect(preview).toMatchObject({ sessionCount: 1, completedCount: 2 });
  await deleteWorkoutPlan(planId, history, preview!.fingerprint);

  const data = getAllStorageData();
  expect(data.workoutPlans.map(({ id }) => id)).toEqual([otherId]);
  expect(data.sessionTemplates).toEqual([]);
  expect(data.exerciseTemplates).toEqual([]);
  const remaining = history === "keep" ? [scheduled, quick, unrelated] : [unrelated];
  expect(data.completedSessions.map(({ id }) => id)).toEqual(remaining);
  expect(data.completedSets.map(({ completed_session_id }) => completed_session_id)).toEqual(remaining);
  if (history === "keep") expect(data.completedSessions[0].name).toBe("Leg day");
});

test("requires fresh confirmation when a workout is added after review", async () => {
  const planId = makePlan();
  const preview = await getPlanDeletionPreview(planId);
  expect(preview?.completedCount).toBe(0);
  makeWorkout(planId, -1, false);
  await expect(deleteWorkoutPlan(planId, "keep", preview!.fingerprint)).rejects.toThrow("changed");
  expect(getAllStorageData().workoutPlans).toHaveLength(1);
});


test("an interrupted table write recovers the deletion and retained history on reload", async () => {
  const planId = makePlan();
  const templateId = insertSessionTemplate({
    workout_plan_id: planId, sequence_order: 1, name: "Leg day",
    target_muscle_groups: "[]", estimated_duration_minutes: 30,
  });
  const workoutId = makeWorkout(planId, templateId, true);
  // Drain ordinary writes before simulating the interruption during deletion.
  await replaceAllStorageData(getAllStorageData());
  const preview = (await getPlanDeletionPreview(planId))!;
  const write = jest.mocked(AsyncStorage.multiSet);
  const multiSet = write.getMockImplementation()!;
  write.mockImplementationOnce(multiSet)
    .mockRejectedValueOnce(new Error("Simulated interruption"));
  const report = jest.spyOn(console, "error").mockImplementation(() => {});
  try {
    await deleteWorkoutPlan(planId, "keep", preview.fingerprint);
  } finally {
    write.mockReset().mockImplementation(multiSet);
    report.mockRestore();
  }

  await jest.isolateModulesAsync(async () => {
    jest.doMock("@react-native-async-storage/async-storage", () => AsyncStorage);
    const fresh = jest.requireActual<typeof import("@/lib/storage/storage")>("@/lib/storage/storage");
    await fresh.initStorage();
    const saved = fresh.getAllStorageData();
    expect(saved.workoutPlans).toEqual([]);
    expect(saved.sessionTemplates).toEqual([]);
    expect(saved.completedSessions[0]).toMatchObject({ id: workoutId, name: "Leg day" });
    expect(saved.completedSets[0]).toMatchObject({ completed_session_id: workoutId, reps: 5 });

    const backup = JSON.parse(JSON.stringify(saved));
    await fresh.resetStorage();
    await fresh.replaceAllStorageData(backup);
    expect(fresh.getAllStorageData()).toEqual(saved);
  });
});

test("a failed deletion commit leaves the plan available for retry", async () => {
  const planId = makePlan();
  await replaceAllStorageData(getAllStorageData());
  const preview = (await getPlanDeletionPreview(planId))!;
  const write = jest.spyOn(AsyncStorage, "multiSet").mockRejectedValueOnce(new Error("Disk full"));
  try {
    await expect(deleteWorkoutPlan(planId, "keep", preview.fingerprint)).rejects.toThrow("Disk full");
  } finally {
    write.mockRestore();
  }
  expect(getAllStorageData().workoutPlans.map(({ id }) => id)).toEqual([planId]);
  await deleteWorkoutPlan(planId, "keep", preview.fingerprint);
  expect(getAllStorageData().workoutPlans).toEqual([]);
});
