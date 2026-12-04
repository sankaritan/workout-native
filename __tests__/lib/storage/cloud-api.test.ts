/** @jest-environment node */

import { readFileSync } from "node:fs";
import { onRequest } from "../../../functions/api/[[path]]";
import { cloudDeletionFingerprint, previewPlanDeletion } from "@/lib/storage/plan-deletion";
import type { CloudRecord } from "@/lib/cloud/model";

const issuer = "https://test-team.cloudflareaccess.com";
const host = "workout-test.pages.dev";
const audience = "test-audience";
const firstEmail = "runner.one@gmail.com";
const secondEmail = "runner.two@gmail.com";

type Parameters = (string | number | null)[];
type Row = Record<string, unknown>;
interface SqliteStatement {
  all(...args: Parameters): Row[];
  get(...args: Parameters): Row | undefined;
  run(...args: Parameters): { changes: number };
}
interface Sqlite {
  prepare(sql: string): SqliteStatement;
  exec(sql: string): void;
  close(): void;
}

// Node 22's SQLite runs the same SQL as D1, including transactional batches.
const { DatabaseSync } = require("node:process").getBuiltinModule("node:sqlite") as {
  DatabaseSync: new (path: string) => Sqlite;
};

class Binding {
  constructor(readonly sqlite: Sqlite) {}
  prepare(sql: string) {
    return new Statement(this.sqlite.prepare(sql), /^SELECT\b/i.test(sql));
  }
  async batch<T>(statements: Statement[]) {
    this.sqlite.exec("BEGIN");
    try {
      const results = statements.map((statement) => statement.run<T>());
      this.sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      this.sqlite.exec("ROLLBACK");
      throw error;
    }
  }
}

class Statement {
  constructor(private sql: SqliteStatement, private read: boolean, private parameters: Parameters = []) {}
  bind(...args: Parameters) {
    return new Statement(this.sql, this.read, args);
  }
  async first<T>() {
    return (this.sql.get(...this.parameters) as T | undefined) ?? null;
  }
  run<T>() {
    if (this.read) {
      return { results: this.sql.all(...this.parameters) as T[], meta: { changes: 0 } };
    }
    return { results: [], meta: this.sql.run(...this.parameters) };
  }
}

let db: Sqlite;
let keyPair: CryptoKeyPair;
let certs: jest.SpiedFunction<typeof fetch>;

beforeAll(async () => {
  keyPair = await crypto.subtle.generateKey({
    name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256",
  }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  certs = jest.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ keys: [{ ...jwk, kid: "test-key" }] }));
});

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(readFileSync("terraform/migrations/0001_accounts.sql", "utf8"));
  setAllowed([firstEmail, secondEmail]);
});

afterEach(() => db.close());
afterAll(() => certs.mockRestore());

function setAllowed(emails: string[]) {
  db.prepare("INSERT OR REPLACE INTO workout_access VALUES (1, ?)").run(JSON.stringify(emails));
}

async function token(email: string, overrides: Row = {}) {
  const encode = (value: Row) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const content = `${encode({ alg: "RS256", kid: "test-key" })}.${encode({
    iss: issuer, aud: [audience], sub: email, email, exp: Math.floor(Date.now() / 1000) + 60, ...overrides,
  })}`;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keyPair.privateKey, new TextEncoder().encode(content));
  return `${content}.${Buffer.from(signature).toString("base64url")}`;
}

function call(jwt: string | null, path = "account", init: RequestInit = {}, hostname = host) {
  const headers = new Headers(init.headers);
  if (jwt) headers.set("Cf-Access-Jwt-Assertion", jwt);
  return onRequest({
    request: new Request(`https://${hostname}/api/${path}`, { ...init, headers }),
    env: { WORKOUT_DB: new Binding(db), WORKOUT_HOST: host, ACCESS_ISSUER: issuer, ACCESS_AUDIENCE: audience },
  });
}

function write(jwt: string, accountId: string, payload: Row, id = crypto.randomUUID()) {
  return call(jwt, "operations", {
    method: "POST", headers: {
      Origin: `https://${host}`,
      "Content-Type": "application/json",
      "X-Workout-Account": accountId,
    }, body: JSON.stringify({ id, ...payload }),
  });
}

const plan: CloudRecord[] = [
  { kind: "workoutPlans", key: "1", value: { id: 1, name: "Test plan" } },
  { kind: "sessionTemplates", key: "2", value: { id: 2, workout_plan_id: 1 } },
  { kind: "exerciseTemplates", key: "3", value: { id: 3, session_template_id: 2, exercise_id: 1 } },
];

test("sign-in, export and writes are scoped to a verified allowlisted account", async () => {
  const jwt = await token(firstEmail);
  const other = await token(secondEmail);
  const bootstrap = await call(jwt);
  expect(await bootstrap.clone().json()).toEqual(expect.objectContaining({ accountId: expect.any(String) }));
  const { accountId } = await bootstrap.json();
  expect((await write(jwt, accountId, { changes: plan })).status).toBe(200);
  expect((await (await call(other)).json()).rows).toEqual([]);
  expect((await write(other, accountId, { changes: plan })).status).toBe(401);
  const exportRequest = { headers: { "X-Workout-Account": accountId } };
  expect((await call(other, "export", exportRequest)).status).toBe(401);
  const exported = await call(jwt, "export", exportRequest);
  expect(exported.headers.get("Cache-Control")).toBe("private, no-store");
  expect((await exported.json()).rows).toHaveLength(3);
  expect((await call(jwt, "account", {}, `preview.${host}`)).status).toBe(404);
  setAllowed([secondEmail]);
  expect((await call(jwt)).status).toBe(403);
  expect((await write(jwt, accountId, { changes: plan })).status).toBe(403);
  setAllowed([firstEmail, secondEmail]);
  expect((await (await call(jwt)).json()).accountId).toBe(accountId);
});

test("unsigned, expired and wrong-audience identities are denied", async () => {
  expect((await call(null)).status).toBe(401);
  expect((await call(await token(firstEmail, { exp: 0 }))).status).toBe(401);
  expect((await call(await token(firstEmail, { aud: ["another-app"] }))).status).toBe(401);
  const signed = await token(firstEmail);
  expect((await call(signed.replace(/\.[^.]+$/, ".AAAA"))).status).toBe(401);
});

test("simultaneous starts coalesce, retries are idempotent and closed workouts stay closed", async () => {
  const jwt = await token(firstEmail);
  const bootstrap = await call(jwt);
  expect(await bootstrap.clone().json()).toEqual(expect.objectContaining({ accountId: expect.any(String) }));
  const { accountId } = await bootstrap.json();
  expect((await write(jwt, accountId, { changes: plan })).status).toBe(200);
  const start = { start: { planId: 1, templateId: 2 } };
  const [a, b] = await Promise.all([write(jwt, accountId, start), write(jwt, accountId, start)]);
  expect(a.status).toBe(200);
  expect(b.status).toBe(200);
  const { workoutId } = await a.json();
  expect((await b.json()).workoutId).toBe(workoutId);

  const edit = (weight: number) => ({ changes: [{ kind: "sets", key: `${workoutId}:1:1`, value: {
    sessionId: workoutId, exerciseId: 1, setNumber: 1, weight, reps: 5,
    isCompleted: true, isWarmup: false, unit: "kg", completedAt: "2026-01-01T12:00:00Z",
  } }] });
  const firstOperation = crypto.randomUUID();
  expect((await write(jwt, accountId, edit(10), firstOperation)).status).toBe(200);
  expect((await write(jwt, accountId, edit(20))).status).toBe(200);
  expect((await write(jwt, accountId, edit(10), firstOperation)).status).toBe(200);
  const { rows } = await (await call(jwt)).json();
  expect(rows.find((row: CloudRecord) => row.kind === "sets").value.weight).toBe(20);
  expect((await write(jwt, accountId, { changes: [{
    kind: "completedSessions", key: String(workoutId), value: { id: workoutId, completed_at: "2026-01-01T12:00:00Z" },
  }] })).status).toBe(200);
  expect((await write(jwt, accountId, edit(30))).status).toBe(409);
});


test.each(["keep", "erase"])("atomically deletes a plan with history choice %s", async (history) => {
  const jwt = await token(firstEmail);
  const { accountId } = await (await call(jwt)).json();
  const templates: CloudRecord[] = Array.from({ length: 96 }, (_, index) => ({
    kind: "exerciseTemplates", key: String(index + 10),
    value: { id: index + 10, session_template_id: 2, exercise_id: 1 },
  }));
  expect((await write(jwt, accountId, { changes: [
    ...plan.map((row) => row.kind === "sessionTemplates" ? { ...row, value: { ...row.value, name: "Leg day" } } : row),
    ...templates.slice(0, 90),
  ] })).status).toBe(200);
  expect((await write(jwt, accountId, { changes: templates.slice(90) })).status).toBe(200);

  async function review() {
    const { rows } = await (await call(jwt)).json();
    return cloudDeletionFingerprint(previewPlanDeletion(rows, 1)!.fingerprint);
  }
  const initial = await review();
  const start = { start: { planId: 1, templateId: 2 } };
  const { workoutId } = await (await write(jwt, accountId, start)).json();
  const edit = (setNumber: number) => ({ changes: [{
    kind: "sets", key: `${workoutId}:1:${setNumber}`, value: {
      sessionId: workoutId, exerciseId: 1, setNumber, weight: 10, reps: 5,
      isCompleted: true, isWarmup: false, unit: "kg", completedAt: "2026-01-01T12:00:00Z",
    },
  }] });
  expect((await write(jwt, accountId, edit(1))).status).toBe(200);
  const deletion = (fingerprint: string) => ({ deletePlan: { planId: 1, history, fingerprint } });
  expect((await write(jwt, accountId, deletion(initial))).status).toBe(409);
  const withDraft = await review();
  expect((await write(jwt, accountId, edit(2))).status).toBe(200);
  expect((await write(jwt, accountId, deletion(withDraft))).status).toBe(409);
  const withBothSets = await review();
  expect((await write(jwt, accountId, { changes: [{
    kind: "completedSessions", key: String(workoutId), value: { id: workoutId, completed_at: "2026-01-01T12:00:00Z" },
  }] })).status).toBe(200);
  expect((await write(jwt, accountId, deletion(withBothSets))).status).toBe(409);

  const operationId = crypto.randomUUID();
  const confirmed = deletion(await review());
  expect((await write(jwt, accountId, confirmed, operationId)).status).toBe(200);
  expect((await write(jwt, accountId, confirmed, operationId)).status).toBe(200);
  expect((await write(jwt, accountId, start)).status).toBe(409);
  expect((await write(jwt, accountId, edit(3))).status).toBe(409);
  expect((await write(jwt, accountId, { changes: plan })).status).toBe(409);
  const { rows } = await (await call(jwt)).json() as { rows: CloudRecord[] };
  const remaining = rows.filter(({ kind }) => kind !== "deletedPlans");
  if (history === "keep") {
    expect(remaining).toHaveLength(3);
    expect(remaining.find((row) => row.kind === "completedSessions")?.value?.name).toBe("Leg day");
    expect(remaining.filter((row) => row.kind === "sets")).toHaveLength(2);
  } else {
    expect(remaining).toEqual([]);
  }
});
