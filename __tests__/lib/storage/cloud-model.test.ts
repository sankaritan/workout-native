import { applyChanges, type CloudRecord } from "@/lib/cloud/model";

const time = "2026-01-01T12:00:00.000Z";
const workout: CloudRecord = {
  kind: "completedSessions", key: "10", value: {
    id: 10, workout_plan_id: 1, session_template_id: 2, started_at: time,
    completed_at: null, notes: null,
  },
};
const edit = (number: number, weight: number): CloudRecord => ({
  kind: "sets", key: `10:3:${number}`,
  value: { sessionId: 10, exerciseId: 3, setNumber: number, weight, reps: 5, isCompleted: true },
});

test("independent sets survive and the last received edit wins for the same set", () => {
  const first = applyChanges([workout], [edit(1, 5), edit(2, 10)]);
  expect(applyChanges(first, [edit(1, 15)])).toEqual([workout, edit(1, 15), edit(2, 10)]);
});

test("edits cannot reopen or recreate a closed workout", () => {
  const closed = applyChanges([workout], [{ ...workout, value: { ...workout.value, completed_at: time } }]);
  expect(() => applyChanges(closed, [edit(1, 5)])).toThrow("Workout is closed");
  expect(() => applyChanges([], [edit(1, 5)])).toThrow("Workout is closed");
});

test("finishing keeps logged sets and drops incomplete inputs", () => {
  const draft = edit(2, 10);
  const active = applyChanges([workout], [
    edit(1, 5), { ...draft, value: { ...draft.value, isCompleted: false } },
  ]);
  const closed = { ...workout, value: { ...workout.value, completed_at: time } };
  expect(applyChanges(active, [closed])).toEqual([closed, edit(1, 5)]);
});

test("discard removes all sets attached to the workout", () => {
  expect(applyChanges([workout, edit(1, 5), edit(2, 10)], [{ ...workout, value: null }])).toEqual([]);
});
