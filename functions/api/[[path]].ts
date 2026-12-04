import { applyPlanDeletion, cloudDeletionFingerprint, PlanDeletionChanged, previewPlanDeletion } from "../../lib/storage/plan-deletion";
import { verifyAccess } from "../../lib/cloud/access";
import {
  applyChanges, entityKinds, InvalidChange, recordKey,
  type CloudRecord, type Operation,
} from "../../lib/cloud/model";

interface Statement {
  bind(...parameters: (string | number | null)[]): Statement;
  first<T>(): Promise<T | null>;
}
interface Database {
  prepare(sql: string): Statement;
  batch<T>(statements: Statement[]): Promise<{ results: T[]; meta: { changes: number } }[]>;
}
interface Env {
  WORKOUT_DB: Database;
  WORKOUT_HOST: string;
  ACCESS_ISSUER: string;
  ACCESS_AUDIENCE: string;
}

interface Account {
  id: string;
  queue_key: string;
}
type SqlRecord = { kind: CloudRecord["kind"]; record_key: string; value: string };
const json = (body: unknown, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
});
const positiveId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const date = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value));

function validateChange(row: CloudRecord) {
  if (!row || typeof row.key !== "string" ||
    (row.value !== null && (!row.value || typeof row.value !== "object" || Array.isArray(row.value)))) {
    throw new InvalidChange("Invalid record");
  }
  const value = row.value;
  if (row.kind === "sets") {
    if (!/^\d+:\d+:\d+$/.test(row.key)) throw new InvalidChange("Invalid set");
    if (!value) return;
    const { sessionId, exerciseId, setNumber, weight, reps, isCompleted, completedAt } = value;
    if (row.key !== `${sessionId}:${exerciseId}:${setNumber}` ||
      !positiveId(sessionId) || !positiveId(exerciseId) || !positiveId(setNumber) ||
      (weight !== null && (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0)) ||
      (reps !== null && (typeof reps !== "number" || !Number.isSafeInteger(reps) || reps < 0)) ||
      typeof isCompleted !== "boolean" || typeof value.isWarmup !== "boolean" ||
      !["kg", "lbs"].includes(String(value.unit)) ||
      (isCompleted && (weight === null || reps === null || !date(completedAt)))) {
      throw new InvalidChange("Invalid set");
    }
  } else if (row.kind === "preferences") {
    if (row.key !== "personal" || !value || typeof value.onboarding_completed !== "boolean" ||
      !["kg", "lbs"].includes(String(value.unit_preference))) throw new InvalidChange("Invalid preferences");
  } else if (row.kind === "exercises" && (Number(row.key) < 10000 || typeof value?.name !== "string" ||
    !value.name.trim() || value.name.length > 80)) {
    throw new InvalidChange("Invalid custom exercise");
  } else if (row.kind === "deletedPlans" || !entityKinds.includes(row.kind) || !positiveId(Number(row.key)) ||
    (value && String(value.id) !== row.key) ||
    (row.kind === "completedSessions" ? Boolean(value && !date(value.completed_at)) : !value)) {
    throw new InvalidChange("Invalid record");
  }
}

async function readAccount(db: Database, accountId: string) {
  const [account, records] = await db.batch<SqlRecord | { revision: number }>([
    db.prepare("SELECT revision FROM accounts WHERE id = ?").bind(accountId),
    db.prepare("SELECT kind, record_key, value FROM workout_records WHERE account_id = ?").bind(accountId),
  ]);
  return {
    revision: (account.results[0] as { revision: number } | undefined)?.revision,
    rows: (records.results as SqlRecord[]).map((row): CloudRecord => ({
      kind: row.kind, key: row.record_key, value: JSON.parse(row.value),
    })),
  };
}

function startWorkout(rows: CloudRecord[], start: Extract<Operation, { start: unknown }>["start"]) {
  if (!start || typeof start !== "object") throw new InvalidChange("Invalid workout");
  const { planId, templateId, exerciseId } = start;
  if (!positiveId(planId) || (templateId === undefined) === (exerciseId === undefined) ||
      !rows.some((row) => row.kind === "workoutPlans" && row.key === String(planId)) ||
      (templateId !== undefined && !rows.some((row) => row.kind === "sessionTemplates" &&
        row.key === String(templateId) && row.value?.workout_plan_id === planId)) ||
      (exerciseId !== undefined && !rows.some((row) => row.kind === "exerciseTemplates" &&
        row.value?.exercise_id === exerciseId && rows.some((template) => template.kind === "sessionTemplates" &&
          template.value?.id === row.value?.session_template_id && template.value?.workout_plan_id === planId)))) {
    throw new InvalidChange("Workout plan or exercise not found");
  }
  const existing = rows.find((row) => row.kind === "completedSessions" &&
    row.value?.workout_plan_id === planId && row.value.completed_at === null &&
    row.value.session_template_id === (templateId ?? -1) && row.value.exercise_id === (exerciseId ?? null));
  if (existing) return { rows, workoutId: Number(existing.key) };
  const entropy = crypto.getRandomValues(new Uint32Array(2));
  const workoutId = (entropy[0] & 0xfffff) * 4294967296 + entropy[1] + 1;
  return {
    workoutId,
    rows: [...rows, { kind: "completedSessions", key: String(workoutId), value: {
      id: workoutId, workout_plan_id: planId, session_template_id: templateId ?? -1,
      started_at: new Date().toISOString(), completed_at: null, notes: null,
      session_type: templateId === undefined ? "single" : "plan", exercise_id: exerciseId ?? null,
    } } satisfies CloudRecord],
  };
}

async function commit(db: Database, id: string, email: string, operation: Operation) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const prior = await db.prepare(
      "SELECT workout_id FROM workout_operations WHERE account_id = ? AND operation_id = ?",
    ).bind(id, operation.id).first<{ workout_id: number | null }>();
    if (prior) return json({ workoutId: prior.workout_id });

    const { revision, rows } = await readAccount(db, id);
    if (revision === undefined) return json({ error: "Account changed" }, 403);
    let next: CloudRecord[];
    let workoutId: number | null = null;
    try {
      if ("start" in operation) {
        ({ rows: next, workoutId } = startWorkout(rows, operation.start));
      } else if ("deletePlan" in operation) {
        const { planId, history, fingerprint } = operation.deletePlan;
        const preview = previewPlanDeletion(rows, planId);
        if (!preview || await cloudDeletionFingerprint(preview.fingerprint) !== fingerprint) {
          throw new PlanDeletionChanged();
        }
        next = [
          ...applyPlanDeletion(rows, planId, history),
          { kind: "deletedPlans", key: String(planId), value: { id: planId } },
        ];
      } else {
        operation.changes.forEach(validateChange);
        next = applyChanges(rows, operation.changes);
      }
    } catch (error) {
      if (error instanceof InvalidChange || error instanceof PlanDeletionChanged) {
        // A concurrent retry may have finished between the receipt and snapshot reads.
        const receipt = await db.prepare(
          "SELECT workout_id FROM workout_operations WHERE account_id = ? AND operation_id = ?",
        ).bind(id, operation.id).first<{ workout_id: number | null }>();
        if (receipt) return json({ workoutId: receipt.workout_id });
      }
      throw error;
    }
    const nextKeys = new Set(next.map(recordKey));
    const old = new Map(rows.map((row) => [recordKey(row), row]));
    const commitKey = crypto.randomUUID();
    const claim = db.prepare(`INSERT INTO workout_operations (account_id, operation_id, workout_id, commit_key)
      SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM accounts, workout_access, json_each(workout_access.emails)
        WHERE accounts.id = ? AND revision = ? AND json_each.value = accounts.email)
      ON CONFLICT DO NOTHING`).bind(id, operation.id, workoutId, commitKey, id, revision);
    const guard = "EXISTS (SELECT 1 FROM workout_operations WHERE account_id = ? AND operation_id = ? AND commit_key = ?)";
    const args = [id, operation.id, commitKey] as const;
    const changed = next.filter((row) => old.get(recordKey(row)) !== row);
    const removed = rows.filter((row) => !nextKeys.has(recordKey(row)));
    const result = await db.batch([
      claim,
      db.prepare(`INSERT INTO workout_records (account_id, kind, record_key, value)
        SELECT ?, json_extract(value, '$.kind'), json_extract(value, '$.key'), json_extract(value, '$.value')
        FROM json_each(?) WHERE ${guard}
        ON CONFLICT (account_id, kind, record_key) DO UPDATE SET value = excluded.value`)
        .bind(id, JSON.stringify(changed), ...args),
      db.prepare(`DELETE FROM workout_records WHERE account_id = ? AND (kind, record_key) IN
        (SELECT json_extract(value, '$.kind'), json_extract(value, '$.key') FROM json_each(?)) AND ${guard}`)
        .bind(id, JSON.stringify(removed.map(({ kind, key }) => ({ kind, key }))), ...args),
      db.prepare(`UPDATE accounts SET revision = revision + 1 WHERE id = ? AND ${guard}`).bind(id, ...args),
    ]);
    if (result[0].meta.changes) return json({ workoutId });
    if (!(await allowed(db, email))) return json({ error: "Access denied" }, 403);
  }
  return json({ error: "Try again" }, 503);
}

function allowed(db: Database, email: string) {
  return db.prepare("SELECT 1 FROM workout_access, json_each(workout_access.emails) WHERE json_each.value = ?")
    .bind(email).first();
}

export async function onRequest({ request, env }: { request: Request; env: Env }): Promise<Response> {
  const url = new URL(request.url);
  if (url.hostname !== env.WORKOUT_HOST || !env.WORKOUT_DB) return json({ error: "Unavailable" }, 404);
  try {
    const jwt = request.headers.get("Cf-Access-Jwt-Assertion");
    const user = jwt ? await verifyAccess(jwt, env.ACCESS_ISSUER, env.ACCESS_AUDIENCE).catch(() => null) : null;
    if (!user) return json({ error: "Sign in required" }, 401);
    const db = env.WORKOUT_DB;
    const allow = await allowed(db, user.email);
    if (!allow) return json({ error: "Access denied" }, 403);
    let account = await db.prepare("SELECT id, queue_key FROM accounts WHERE email = ?")
      .bind(user.email).first<Account>();
    if (!account && request.method === "GET" && url.pathname === "/api/account") {
      account = await db.prepare(`INSERT INTO accounts (id, email, queue_key) VALUES (?, ?, ?)
        ON CONFLICT (email) DO UPDATE SET email = excluded.email RETURNING id, queue_key`)
        .bind(crypto.randomUUID(), user.email, btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))))
        .first<Account>();
    }
    if (!account) return json({ error: "Account changed" }, 403);
    if (request.method === "GET" && url.pathname === "/api/account") {
      const { rows } = await readAccount(db, account.id);
      return json({ accountId: account.id, queueKey: account.queue_key, ...user, rows });
    }
    if (request.method === "GET" && url.pathname === "/api/export") {
      if (request.headers.get("X-Workout-Account") !== account.id) return json({ error: "Account changed" }, 401);
      const { rows } = await readAccount(db, account.id);
      return json({ version: 1, exportedAt: new Date().toISOString(), rows });
    }
    if (request.method !== "POST" || url.pathname !== "/api/operations") return json({ error: "Not found" }, 404);
    if (request.headers.get("Origin") !== url.origin ||
      request.headers.get("X-Workout-Account") !== account.id) return json({ error: "Account changed" }, 401);
    if (!request.headers.get("Content-Type")?.startsWith("application/json")) return json({ error: "Expected JSON" }, 415);
    const body = await request.text();
    if (body.length > 200_000) return json({ error: "Change is too large" }, 413);
    const operation: Operation = JSON.parse(body);
    if (!operation || typeof operation !== "object" || !/^[a-f0-9-]{36}$/.test(operation.id) ||
      ["start", "changes", "deletePlan"].filter((key) => key in operation).length !== 1) {
      return json({ error: "Invalid operation" }, 400);
    }
    if ("deletePlan" in operation) {
      const deletion = operation.deletePlan;
      if (!deletion || !positiveId(deletion.planId) ||
        (deletion.history !== "keep" && deletion.history !== "erase") ||
        typeof deletion.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(deletion.fingerprint)) {
        return json({ error: "Invalid deletion" }, 400);
      }
    }
    if ("changes" in operation && (!Array.isArray(operation.changes) || !operation.changes.length ||
      operation.changes.length > 95)) return json({ error: "Invalid operation" }, 400);
    return await commit(db, account.id, user.email, operation);
  } catch (error) {
    if (error instanceof InvalidChange || error instanceof PlanDeletionChanged) return json({ error: error.message }, 409);
    if (error instanceof SyntaxError) return json({ error: "Invalid request" }, 400);
    return json({ error: "Cloud storage unavailable" }, 503);
  }
}
