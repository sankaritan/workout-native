/**
 * Cross-platform storage using AsyncStorage
 * Works on both web and mobile (iOS/Android)
 *
 * This replaces expo-sqlite which doesn't work reliably on web.
 * Data is stored as JSON in AsyncStorage.
 */

import { changesBetween, cloudCanEditPlan, cloudEnabled, deleteCloudPlan, getCloudAccount, queueChanges } from "@/lib/cloud/client";
import { entityKinds, type CloudRecord, type LoggedSet } from "@/lib/cloud/model";
import { applyPlanDeletion, PlanDeletionChanged, previewPlanDeletion, type HistoryChoice } from "./plan-deletion";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type {
  Exercise,
  WorkoutPlan,
  WorkoutSessionTemplate,
  SessionExerciseTemplate,
  WorkoutSessionCompleted,
  WorkoutSessionType,
  ExerciseSetCompleted,
  ExerciseInsert,
  WorkoutPlanInsert,
  WorkoutSessionTemplateInsert,
  SessionExerciseTemplateInsert,
  WorkoutSessionCompletedInsert,
  ExerciseSetCompletedInsert,
  MuscleGroup,
  Equipment,
} from "./types";

// Storage keys
const KEYS = {
  exercises: "workout_exercises",
  workoutPlans: "workout_plans",
  sessionTemplates: "workout_session_templates",
  exerciseTemplates: "workout_exercise_templates",
  completedSessions: "workout_completed_sessions",
  completedSets: "workout_completed_sets",
  idCounters: "workout_id_counters",
} as const;

// A single durable write records a deletion before updating the legacy table keys.
const DELETION_JOURNAL = "workout_plan_deletion";
type StorageEntries = [string, string][];
let localWrites = Promise.resolve();
let deletingLocalPlan = false;

function serializeLocalWrite<T>(write: () => Promise<T>): Promise<T> {
  const result = localWrites.then(write);
  localWrites = result.then(() => {}, () => {});
  return result;
}

// ID counter management
interface IdCounters {
  exercises: number;
  workoutPlans: number;
  sessionTemplates: number;
  exerciseTemplates: number;
  completedSessions: number;
  completedSets: number;
}

// In-memory cache for synchronous access
let cache: {
  exercises: Exercise[];
  workoutPlans: WorkoutPlan[];
  sessionTemplates: WorkoutSessionTemplate[];
  exerciseTemplates: SessionExerciseTemplate[];
  completedSessions: WorkoutSessionCompleted[];
  completedSets: ExerciseSetCompleted[];
  idCounters: IdCounters;
  initialized: boolean;
} = {
  exercises: [],
  workoutPlans: [],
  sessionTemplates: [],
  exerciseTemplates: [],
  completedSessions: [],
  completedSets: [],
  idCounters: {
    exercises: 0,
    workoutPlans: 0,
    sessionTemplates: 0,
    exerciseTemplates: 0,
    completedSessions: 0,
    completedSets: 0,
  },
  initialized: false,
};

let cloudCatalog: Exercise[] = [];
let cloudBaseline: CloudRecord[] = [];
let loggedSets: LoggedSet[] = [];
let metadataScheduled = false;
let initializingLocalReset = false;

export function projectCloudStorage(rows: CloudRecord[], catalog = cloudCatalog) {
  cloudCatalog = catalog;
  cloudBaseline = rows;
  const records = <T,>(kind: CloudRecord["kind"]) =>
    rows.filter((row) => row.kind === kind && row.value).map((row) => ({ ...row.value })) as T[];
  cache.exercises = [...catalog, ...records<Exercise>("exercises")];
  cache.workoutPlans = records<WorkoutPlan>("workoutPlans");
  cache.sessionTemplates = records<WorkoutSessionTemplate>("sessionTemplates");
  cache.exerciseTemplates = records<SessionExerciseTemplate>("exerciseTemplates");
  cache.completedSessions = records<WorkoutSessionCompleted>("completedSessions");
  loggedSets = records<LoggedSet>("sets");
  cache.completedSets = loggedSets.flatMap((set, index) =>
    set.isCompleted && set.weight !== null && set.reps !== null && set.completedAt ? [{
      id: index + 1,
      completed_session_id: set.sessionId,
      exercise_id: set.exerciseId,
      set_number: set.setNumber,
      weight: set.weight,
      reps: set.reps,
      is_warmup: set.isWarmup ?? false,
      completed_at: set.completedAt,
      unit: set.unit,
    }] : [],
  );
  cache.initialized = true;
}

export function getLoggedSets(sessionId: number) {
  const active = cache.completedSessions.find((session) => session.id === sessionId)?.completed_at === null;
  return loggedSets.filter((set) => set.sessionId === sessionId && (active || set.isCompleted))
    .sort((a, b) => a.setNumber - b.setNumber);
}

export function getCloudPreferences() {
  const value = cloudBaseline.find((row) => row.kind === "preferences")?.value;
  return {
    onboarding_completed: value?.onboarding_completed === true,
    unit_preference: value?.unit_preference === "lbs" ? "lbs" as const : "kg" as const,
  };
}

export function setCloudPreferences(changes: Partial<ReturnType<typeof getCloudPreferences>>) {
  flushMetadata();
  if (!cloudCanEditPlan()) throw new Error("Connect to save account preferences.");
  queueChanges([{ kind: "preferences", key: "personal", value: { ...getCloudPreferences(), ...changes } }]);
}

function flushMetadata() {
  if (!metadataScheduled) return;
  metadataScheduled = false;
  if (!getCloudAccount()) return;
  const rows = entityKinds.filter((kind) => kind !== "completedSessions").flatMap((kind) =>
    cache[kind].filter((row) => kind !== "exercises" || row.id > cloudCatalog.length)
      .map((value): CloudRecord => ({ kind, key: String(value.id), value: { ...value } })),
  );
  queueChanges(changesBetween(cloudBaseline, rows));
}

export async function clearLegacyWorkoutData() {
  const marker = "workout-cloud-fresh-start";
  if (localStorage.getItem(marker)) return false;
  const keys = [DELETION_JOURNAL, ...Object.values(KEYS),
    ...["onboarding_completed", "unit_preference", "strava_sync_enabled", "strava_connected",
      "strava_install_id", "strava_sync_token", "strava_last_sync_at", "strava_last_sync_error",
      "strava_sync_outbox"].map((key) => `@workout_app:${key}`),
  ];
  const found = (await AsyncStorage.multiGet(keys)).some(([, value]) => value !== null);
  await AsyncStorage.multiRemove(keys);
  localStorage.setItem(marker, "1");
  return found;
}

// ============================================================================
// Initialization
// ============================================================================

/**
 * Check if storage is initialized
 */
export function isStorageInitialized(): boolean {
  return cache.initialized;
}

/**
 * Initialize storage - loads data from AsyncStorage into memory cache
 * This MUST be called before using any other storage functions
 */
export async function initStorage(): Promise<void> {
  if (cache.initialized) {
    console.log("Storage already initialized");
    return;
  }

  console.log("Initializing storage...");

  try {
    const journal = (await AsyncStorage.multiGet([DELETION_JOURNAL]))
      .find(([key]) => key === DELETION_JOURNAL)?.[1];
    if (journal) {
      await AsyncStorage.multiSet(JSON.parse(journal) as StorageEntries);
      await AsyncStorage.multiRemove([DELETION_JOURNAL]);
    }
    // Load all data from AsyncStorage
    const [
      exercisesJson,
      workoutPlansJson,
      sessionTemplatesJson,
      exerciseTemplatesJson,
      completedSessionsJson,
      completedSetsJson,
      idCountersJson,
    ] = await AsyncStorage.multiGet([
      KEYS.exercises,
      KEYS.workoutPlans,
      KEYS.sessionTemplates,
      KEYS.exerciseTemplates,
      KEYS.completedSessions,
      KEYS.completedSets,
      KEYS.idCounters,
    ]);

    cache.exercises = exercisesJson[1] ? JSON.parse(exercisesJson[1]) : [];
    cache.workoutPlans = workoutPlansJson[1] ? JSON.parse(workoutPlansJson[1]) : [];
    cache.sessionTemplates = sessionTemplatesJson[1] ? JSON.parse(sessionTemplatesJson[1]) : [];
    cache.exerciseTemplates = exerciseTemplatesJson[1] ? JSON.parse(exerciseTemplatesJson[1]) : [];

    const completedSessionsRaw: WorkoutSessionCompleted[] = completedSessionsJson[1]
      ? JSON.parse(completedSessionsJson[1])
      : [];
    cache.completedSessions = completedSessionsRaw.map((session) => ({
      session_type: "plan",
      exercise_id: null,
      name: null,
      ...session,
    }));

    cache.completedSets = completedSetsJson[1] ? JSON.parse(completedSetsJson[1]) : [];
    cache.idCounters = idCountersJson[1]
      ? JSON.parse(idCountersJson[1])
      : {
          exercises: 0,
          workoutPlans: 0,
          sessionTemplates: 0,
          exerciseTemplates: 0,
          completedSessions: 0,
          completedSets: 0,
        };

    cache.initialized = true;
    console.log("Storage initialized successfully");
  } catch (error) {
    console.error("Failed to initialize storage:", error);
    throw error;
  }
}

/**
 * Persist cache to AsyncStorage (call after modifications)
 */
async function persistCache(): Promise<void> {
  if (initializingLocalReset) return;
  if (getCloudAccount()) {
    if (!metadataScheduled) {
      metadataScheduled = true;
      queueMicrotask(flushMetadata);
    }
    return;
  }
  const entries = storageEntries(cache);
  await serializeLocalWrite(async () => {
    await AsyncStorage.multiSet(entries);
    if (deletionJournalPending) {
      await AsyncStorage.multiRemove([DELETION_JOURNAL]);
      deletionJournalPending = false;
    }
  });
}

let deletionJournalPending = false;

function storageEntries(data: typeof cache): StorageEntries {
  return (Object.keys(KEYS) as (keyof typeof KEYS)[])
    .map((key) => [KEYS[key], JSON.stringify(data[key])]);
}

function ensureLocalWriteAvailable() {
  if (deletingLocalPlan) throw new Error("Wait for the plan deletion to finish.");
}

/**
 * Reset local workout storage and optionally initialize a replacement before saving.
 */
export async function resetStorage(initialize?: () => void): Promise<void> {
  ensureLocalWriteAvailable();
  if (getCloudAccount()) throw new Error("Reset is only available for local storage.");
  const previous = cache;
  cache = {
    exercises: [],
    workoutPlans: [],
    sessionTemplates: [],
    exerciseTemplates: [],
    completedSessions: [],
    completedSets: [],
    idCounters: {
      exercises: 0,
      workoutPlans: 0,
      sessionTemplates: 0,
      exerciseTemplates: 0,
      completedSessions: 0,
      completedSets: 0,
    },
    initialized: true,
  };
  try {
    initializingLocalReset = true;
    initialize?.();
    initializingLocalReset = false;
    await persistCache();
  } catch (error) {
    cache = previous;
    throw error;
  } finally {
    initializingLocalReset = false;
  }
}

// Helper to ensure storage is initialized
function ensureInitialized(): void {
  if (!cache.initialized) {
    throw new Error("Storage not initialized. Call initStorage() first.");
  }
}

// Generate next ID for a table
function getNextId(table: keyof IdCounters): number {
  ensureLocalWriteAvailable();
  if (getCloudAccount()) {
    if (!cloudCanEditPlan()) throw new Error("Connect to save changes.");
    const entropy = crypto.getRandomValues(new Uint32Array(2));
    return (entropy[0] & 0xfffff) * 4294967296 + entropy[1] + 10000;
  }
  cache.idCounters[table]++;
  return cache.idCounters[table];
}

// ============================================================================
// Exercise queries
// ============================================================================

export function getAllExercises(): Exercise[] {
  ensureInitialized();
  return [...cache.exercises].sort((a, b) => a.name.localeCompare(b.name));
}

export function getExerciseById(id: number): Exercise | null {
  ensureInitialized();
  return cache.exercises.find((e) => e.id === id) ?? null;
}

export function getExercisesByMuscleGroup(muscleGroup: MuscleGroup): Exercise[] {
  ensureInitialized();
  return cache.exercises
    .filter((e) => e.muscle_group === muscleGroup)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getCompoundExercises(): Exercise[] {
  ensureInitialized();
  return cache.exercises
    .filter((e) => e.priority <= 3)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function insertExercise(exercise: ExerciseInsert): number {
  ensureInitialized();
  const id = getNextId("exercises");
  const newExercise: Exercise = { ...exercise, id };
  cache.exercises.push(newExercise);
  // Fire and forget persist - won't block
  persistCache().catch(console.error);
  return id;
}

export function updateExercise(id: number, exercise: Exercise): void {
  ensureInitialized();
  const index = cache.exercises.findIndex((e) => e.id === id);
  if (index !== -1) {
    cache.exercises[index] = exercise;
    // Fire and forget persist - won't block
    persistCache().catch(console.error);
  }
}

// ============================================================================
// Workout Plan queries
// ============================================================================

export function getAllWorkoutPlans(): WorkoutPlan[] {
  ensureInitialized();
  return [...cache.workoutPlans].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}

export function getActiveWorkoutPlan(): WorkoutPlan | null {
  ensureInitialized();
  const activePlans = cache.workoutPlans
    .filter((p) => p.is_active)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  return activePlans[0] ?? null;
}

export function getWorkoutPlanById(id: number): WorkoutPlan | null {
  ensureInitialized();
  return cache.workoutPlans.find((p) => p.id === id) ?? null;
}

function localDeletionRecords(): CloudRecord[] {
  const kinds = ["workoutPlans", "sessionTemplates", "exerciseTemplates", "completedSessions"] as const;
  return [
    ...kinds.flatMap((kind) => cache[kind].map((value) => ({ kind, key: String(value.id), value: { ...value } }))),
    ...cache.completedSets.map((set): CloudRecord => ({
      kind: "sets", key: String(set.id), value: { ...set, sessionId: set.completed_session_id },
    })),
  ];
}

export async function getPlanDeletionPreview(planId: number) {
  ensureInitialized();
  return previewPlanDeletion(getCloudAccount() ? cloudBaseline : localDeletionRecords(), planId);
}

export async function deleteWorkoutPlan(planId: number, history: HistoryChoice, fingerprint: string) {
  ensureInitialized();
  ensureLocalWriteAvailable();
  if (cloudEnabled || getCloudAccount()) {
    flushMetadata();
    return deleteCloudPlan(planId, history, fingerprint);
  }
  const rows = localDeletionRecords();
  if (previewPlanDeletion(rows, planId)?.fingerprint !== fingerprint) throw new PlanDeletionChanged();

  const remaining = applyPlanDeletion(rows, planId, history);
  const ids = (kind: CloudRecord["kind"]) => new Set(remaining.filter((row) => row.kind === kind).map((row) => row.key));
  const plans = ids("workoutPlans");
  const templates = ids("sessionTemplates");
  const exercises = ids("exerciseTemplates");
  const sets = ids("sets");
  const next = {
    ...cache,
    workoutPlans: cache.workoutPlans.filter(({ id }) => plans.has(String(id))),
    sessionTemplates: cache.sessionTemplates.filter(({ id }) => templates.has(String(id))),
    exerciseTemplates: cache.exerciseTemplates.filter(({ id }) => exercises.has(String(id))),
    completedSessions: remaining.filter((row) => row.kind === "completedSessions")
      .map((row) => row.value as unknown as WorkoutSessionCompleted),
    completedSets: cache.completedSets.filter(({ id }) => sets.has(String(id))),
  };

  deletingLocalPlan = true;
  try {
    await serializeLocalWrite(async () => {
      const entries = storageEntries(next);
      await AsyncStorage.multiSet([[DELETION_JOURNAL, JSON.stringify(entries)]]);
      cache = next;
      deletionJournalPending = true;
      try {
        await AsyncStorage.multiSet(entries);
        await AsyncStorage.multiRemove([DELETION_JOURNAL]);
        deletionJournalPending = false;
      } catch (error) {
        // The deletion is committed. The next save or reload can finish updating the table keys.
        console.error("Workout storage cleanup will be retried:", error);
      }
    });
  } finally {
    deletingLocalPlan = false;
  }
}

export function insertWorkoutPlan(plan: WorkoutPlanInsert): number {
  ensureInitialized();
  const id = getNextId("workoutPlans");
  const newPlan: WorkoutPlan = { ...plan, id };
  cache.workoutPlans.push(newPlan);
  persistCache().catch(console.error);
  return id;
}

export function updateWorkoutPlanActiveStatus(id: number, isActive: boolean): void {
  ensureLocalWriteAvailable();
  ensureInitialized();
  const plan = cache.workoutPlans.find((p) => p.id === id);
  if (plan) {
    plan.is_active = isActive;
    persistCache().catch(console.error);
  }
}

export function deactivateAllWorkoutPlans(): void {
  ensureLocalWriteAvailable();
  ensureInitialized();
  cache.workoutPlans.forEach((p) => (p.is_active = false));
  persistCache().catch(console.error);
}

// ============================================================================
// Workout Session Template queries
// ============================================================================

export function getSessionTemplatesByPlanId(planId: number): WorkoutSessionTemplate[] {
  ensureInitialized();
  return cache.sessionTemplates
    .filter((s) => s.workout_plan_id === planId)
    .sort((a, b) => a.sequence_order - b.sequence_order);
}

export function getSessionTemplateById(id: number): WorkoutSessionTemplate | null {
  ensureInitialized();
  return cache.sessionTemplates.find((s) => s.id === id) ?? null;
}

export function insertSessionTemplate(template: WorkoutSessionTemplateInsert): number {
  ensureInitialized();
  const id = getNextId("sessionTemplates");
  const newTemplate: WorkoutSessionTemplate = { ...template, id };
  cache.sessionTemplates.push(newTemplate);
  persistCache().catch(console.error);
  return id;
}

// ============================================================================
// Session Exercise Template queries
// ============================================================================

export function getExerciseTemplatesBySessionId(sessionId: number): SessionExerciseTemplate[] {
  ensureInitialized();
  return cache.exerciseTemplates
    .filter((e) => e.session_template_id === sessionId)
    .sort((a, b) => a.exercise_order - b.exercise_order);
}

export function insertExerciseTemplate(template: SessionExerciseTemplateInsert): number {
  ensureInitialized();
  const id = getNextId("exerciseTemplates");
  const newTemplate: SessionExerciseTemplate = { ...template, id };
  cache.exerciseTemplates.push(newTemplate);
  persistCache().catch(console.error);
  return id;
}

export function getPlanExercises(planId: number): Exercise[] {
  ensureInitialized();
  const sessionTemplates = getSessionTemplatesByPlanId(planId);
  const exerciseIds = new Set<number>();

  sessionTemplates.forEach((session) => {
    const sessionExercises = getExerciseTemplatesBySessionId(session.id);
    sessionExercises.forEach((exercise) => {
      exerciseIds.add(exercise.exercise_id);
    });
  });

  return Array.from(exerciseIds)
    .map((exerciseId) => getExerciseById(exerciseId))
    .filter((exercise): exercise is Exercise => Boolean(exercise))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ============================================================================
// Completed Workout Session queries
// ============================================================================

export function getCompletedSessionsByPlanId(
  planId: number,
  sessionType: WorkoutSessionType | "all" = "plan"
): WorkoutSessionCompleted[] {
  ensureInitialized();
  let sessions = cache.completedSessions.filter((s) => s.workout_plan_id === planId);

  if (sessionType !== "all") {
    sessions = sessions.filter(
      (s) => (s.session_type ?? "plan") === sessionType
    );
  }

  return sessions.sort(
    (a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime()
  );
}

export function getCompletedSessionById(id: number): WorkoutSessionCompleted | null {
  ensureInitialized();
  return cache.completedSessions.find((s) => s.id === id) ?? null;
}

export function getSingleSessionById(id: number): WorkoutSessionCompleted | null {
  const session = getCompletedSessionById(id);
  if (!session) return null;
  return (session.session_type ?? "plan") === "single" ? session : null;
}

export function getSingleSessionsByPlanId(planId: number): WorkoutSessionCompleted[] {
  return getCompletedSessionsByPlanId(planId, "single");
}

/**
 * Count completed sessions for a specific session template
 */
export function getCompletionCountForTemplate(sessionTemplateId: number): number {
  ensureInitialized();
  return cache.completedSessions.filter(
    (s) => s.session_template_id === sessionTemplateId && s.completed_at !== null
  ).length;
}

/**
 * Get completed session for a template by week number (1-based)
 * Week number corresponds to the Nth completion of the template
 */
export function getCompletedSessionForTemplateWeek(
  sessionTemplateId: number,
  weekNumber: number
): WorkoutSessionCompleted | null {
  ensureInitialized();
  if (weekNumber < 1) return null;
  const completedSessions = cache.completedSessions
    .filter((s) => s.session_template_id === sessionTemplateId && s.completed_at !== null)
    .sort((a, b) => new Date(a.completed_at!).getTime() - new Date(b.completed_at!).getTime());
  return completedSessions[weekNumber - 1] ?? null;
}

export function getCompletedSessionsByDateRange(
  startDate: string,
  endDate: string
): WorkoutSessionCompleted[] {
  ensureInitialized();
  return cache.completedSessions
    .filter((s) => {
      const date = s.completed_at ?? s.started_at;
      return date >= startDate && date <= endDate;
    })
    .sort((a, b) => {
      const aDate = a.completed_at ?? a.started_at;
      const bDate = b.completed_at ?? b.started_at;
      return new Date(bDate).getTime() - new Date(aDate).getTime();
    });
}

export function getAllCompletedSessions(): WorkoutSessionCompleted[] {
  ensureInitialized();
  return [...cache.completedSessions].sort(
    (a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime()
  );
}

export function insertCompletedSession(session: WorkoutSessionCompletedInsert): number {
  ensureInitialized();
  const id = getNextId("completedSessions");
  const newSession: WorkoutSessionCompleted = {
    ...session,
    id,
    session_type: session.session_type ?? "plan",
    exercise_id: session.exercise_id ?? null,
    name: session.name ?? null,
  };
  cache.completedSessions.push(newSession);
  persistCache().catch(console.error);
  return id;
}

export function updateCompletedSession(
  id: number,
  completedAt: string,
  notes?: string
): void {
  ensureLocalWriteAvailable();
  ensureInitialized();
  const session = cache.completedSessions.find((s) => s.id === id);
  if (session) {
    session.completed_at = completedAt;
    session.notes = notes ?? null;
    persistCache().catch(console.error);
  }
}

export function deleteCompletedSession(sessionId: number): void {
  ensureLocalWriteAvailable();
  ensureInitialized();
  cache.completedSessions = cache.completedSessions.filter((s) => s.id !== sessionId);
  cache.completedSets = cache.completedSets.filter((s) => s.completed_session_id !== sessionId);
  persistCache().catch(console.error);
}

/**
 * Get in-progress session for a plan (started but not completed)
 * Returns the most recently started session that has completed_at = null
 */
export function getInProgressSessionByPlanId(
  planId: number,
  sessionType: WorkoutSessionType | "all" = "plan"
): WorkoutSessionCompleted | null {
  ensureInitialized();
  const inProgressSessions = cache.completedSessions
    .filter((s) => s.workout_plan_id === planId && s.completed_at === null)
    .filter((s) => sessionType === "all" || (s.session_type ?? "plan") === sessionType)
    .sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime());
  return inProgressSessions[0] ?? null;
}

/**
 * Check if a completed session has any sets entered
 */
export function hasAnyCompletedSets(completedSessionId: number): boolean {
  ensureInitialized();
  return cache.completedSets.some((s) => s.completed_session_id === completedSessionId);
}

/**
 * Get in-progress session for a specific session template
 * Returns the most recent in-progress session (completed_at = null) for this template
 */
export function getInProgressSessionByTemplateId(sessionTemplateId: number): WorkoutSessionCompleted | null {
  ensureInitialized();
  const inProgressSessions = cache.completedSessions
    .filter(
      (s) =>
        s.session_template_id === sessionTemplateId &&
        s.completed_at === null &&
        (s.session_type ?? "plan") === "plan"
    )
    .sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime());
  return inProgressSessions[0] ?? null;
}

export function getInProgressSingleSessionByExercise(
  planId: number,
  exerciseId: number
): WorkoutSessionCompleted | null {
  ensureInitialized();
  const inProgressSessions = cache.completedSessions
    .filter(
      (s) =>
        (s.session_type ?? "plan") === "single" &&
        s.workout_plan_id === planId &&
        s.exercise_id === exerciseId &&
        s.completed_at === null
    )
    .sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime());

  return inProgressSessions[0] ?? null;
}

/**
 * Get most recently completed session for a specific session template
 */
export function getLatestCompletedSessionByTemplateId(
  sessionTemplateId: number
): WorkoutSessionCompleted | null {
  ensureInitialized();
  const completedSessions = cache.completedSessions
    .filter((s) => s.session_template_id === sessionTemplateId && s.completed_at !== null)
    .sort((a, b) => new Date(b.completed_at!).getTime() - new Date(a.completed_at!).getTime());
  return completedSessions[0] ?? null;
}

// ============================================================================
// Completed Exercise Set queries
// ============================================================================

export function getCompletedSetsBySessionId(sessionId: number): ExerciseSetCompleted[] {
  ensureInitialized();
  return cache.completedSets
    .filter((s) => s.completed_session_id === sessionId)
    .sort((a, b) => new Date(a.completed_at).getTime() - new Date(b.completed_at).getTime());
}

export function getCompletedSetsByExerciseId(exerciseId: number): ExerciseSetCompleted[] {
  ensureInitialized();
  const finished = getCloudAccount() ?
    new Set(cache.completedSessions.filter((session) => session.completed_at !== null).map((session) => session.id)) :
    null;
  return cache.completedSets
    .filter((s) => s.exercise_id === exerciseId && (!finished || finished.has(s.completed_session_id)))
    .sort((a, b) => new Date(b.completed_at).getTime() - new Date(a.completed_at).getTime());
}

export function getLastCompletedSetForExercise(
  exerciseId: number,
  excludeSessionId?: number
): ExerciseSetCompleted | null {
  ensureInitialized();
  const sets = cache.completedSets
    .filter(
      (s) =>
        s.exercise_id === exerciseId &&
        !s.is_warmup &&
        s.completed_session_id !== excludeSessionId
    )
    .sort((a, b) => new Date(b.completed_at).getTime() - new Date(a.completed_at).getTime());
  return sets[0] ?? null;
}

export function insertCompletedSet(set: ExerciseSetCompletedInsert): number {
  ensureInitialized();
  if (!getCompletedSessionById(set.completed_session_id)) throw new Error("Workout is no longer available.");
  const id = getNextId("completedSets");
  const newSet: ExerciseSetCompleted = { ...set, id };
  cache.completedSets.push(newSet);
  persistCache().catch(console.error);
  return id;
}

/**
 * Delete all completed sets for a session (used when re-saving session data)
 */
export function deleteCompletedSetsBySessionId(sessionId: number): void {
  ensureLocalWriteAvailable();
  ensureInitialized();
  cache.completedSets = cache.completedSets.filter((s) => s.completed_session_id !== sessionId);
  persistCache().catch(console.error);
}

// ============================================================================
// Complex queries with joins
// ============================================================================

export interface SessionWithExercises extends WorkoutSessionTemplate {
  exercises: (SessionExerciseTemplate & { exercise: Exercise })[];
}

export function getSessionWithExercises(sessionId: number): SessionWithExercises | null {
  ensureInitialized();

  const session = getSessionTemplateById(sessionId);
  if (!session) return null;

  const exerciseTemplates = getExerciseTemplatesBySessionId(sessionId);
  const exercisesWithDetails = exerciseTemplates.map((et) => {
    const exercise = getExerciseById(et.exercise_id);
    return {
      ...et,
      exercise: exercise!,
    };
  });

  return {
    ...session,
    exercises: exercisesWithDetails,
  };
}

export interface CompletedSessionWithDetails extends WorkoutSessionCompleted {
  sets: ExerciseSetCompleted[];
  session_template: WorkoutSessionTemplate | null;
}

export function getCompletedSessionWithDetails(
  sessionId: number
): CompletedSessionWithDetails | null {
  ensureInitialized();

  const session = getCompletedSessionById(sessionId);
  if (!session) return null;

  const sets = getCompletedSetsBySessionId(sessionId);
  const template = getSessionTemplateById(session.session_template_id);

  return {
    ...session,
    sets,
    session_template: template,
  };
}

// ============================================================================
// Backup & Restore
// ============================================================================

/**
 * Get all storage data for backup purposes
 * Returns a copy of the entire cache
 */
export function getAllStorageData() {
  ensureInitialized();
  return {
    exercises: [...cache.exercises],
    workoutPlans: [...cache.workoutPlans],
    sessionTemplates: [...cache.sessionTemplates],
    exerciseTemplates: [...cache.exerciseTemplates],
    completedSessions: [...cache.completedSessions],
    completedSets: [...cache.completedSets],
    idCounters: { ...cache.idCounters },
  };
}

/**
 * Replace all storage data (used for restore from backup)
 * This will overwrite all existing data
 */
export async function replaceAllStorageData(data: {
  exercises: Exercise[];
  workoutPlans: WorkoutPlan[];
  sessionTemplates: WorkoutSessionTemplate[];
  exerciseTemplates: SessionExerciseTemplate[];
  completedSessions: WorkoutSessionCompleted[];
  completedSets: ExerciseSetCompleted[];
  idCounters: IdCounters;
}): Promise<void> {
  ensureLocalWriteAvailable();
  ensureInitialized();
  
  // Update cache
  cache.exercises = data.exercises;
  cache.workoutPlans = data.workoutPlans;
  cache.sessionTemplates = data.sessionTemplates;
  cache.exerciseTemplates = data.exerciseTemplates;
  cache.completedSessions = data.completedSessions;
  cache.completedSets = data.completedSets;
  cache.idCounters = data.idCounters;
  
  // Persist to AsyncStorage
  await persistCache();
  console.log("Storage data replaced successfully");
}
