import { Platform } from "react-native";
import { useSyncExternalStore } from "react";
import { applyChanges, InvalidChange, recordKey, type CloudRecord, type Operation } from "./model";
import { applyPlanDeletion, cloudDeletionFingerprint, PlanDeletionChanged, type HistoryChoice } from "../storage/plan-deletion";
import { importQueueKey, readEdits, removeEdit, saveEdit } from "./queue";

interface Bootstrap {
  accountId: string;
  queueKey: string;
  email: string;
  expiresAt: number;
  rows: CloudRecord[];
}

export const cloudEnabled = Platform?.OS === "web" && !__DEV__;

export class CloudError extends Error {
  constructor(readonly status: number) {
    super(status === 401 ? "Sign in again to access your workouts." :
      status === 403 ? "This Google account does not have access." : "Cloud storage is unavailable. Try again.");
  }
}

let session: Omit<Bootstrap, "queueKey" | "rows"> | undefined;
let queueKey: CryptoKey | undefined;
let rows: CloudRecord[] = [];
let pending: Operation[] = [];
const durable = new Set<string>();
const timestamps = new Map<string, number>();
const rejected = new Set<string>();
let busy: Promise<void> | undefined;
let persistence = Promise.resolve();
let failed = false;
let starting = false;
let signingOut = false;
let lockStatus = 401;
let lastQueued = 0;
let applyProjection: ((rows: CloudRecord[]) => void) | undefined;
let revision = 0;
let snapshotRevision = 0;
const listeners = new Set<() => void>();
let expiryTimer: ReturnType<typeof setTimeout> | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

function notify() {
  revision++;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useCloudRevision() {
  return useSyncExternalStore(subscribe, () => revision, () => 0);
}

export function useCloudSnapshotRevision() {
  return useSyncExternalStore(subscribe, () => snapshotRevision, () => 0);
}

export const getCloudAccount = () => session;
export const getCloudLockStatus = () => lockStatus;
export const hasPendingEdits = () => pending.length > 0;
export const getRejectedEdits = () => pending.filter((edit) => rejected.has(edit.id));
export const cloudCanLeave = () => pending.every((edit) => durable.has(edit.id) && !rejected.has(edit.id));
export const cloudCanEditPlan = () => !cloudEnabled ||
  Boolean(session && navigator.onLine && !signingOut && !starting);

export function syncLabel() {
  if (rejected.size) return "Some edits couldn’t sync. Review them in Settings.";
  if (pending.some((edit) => !durable.has(edit.id))) {
    return failed ? "Couldn’t save on this phone" : "Saving on this phone…";
  }
  if (pending.length) return failed ? "Saved on this phone · sync failed" : "Saved on this phone · sync pending";
  return failed ? "Cloud unavailable" : "Synced";
}

function lock(status = 401) {
  lockStatus = status;
  if (expiryTimer) clearTimeout(expiryTimer);
  if (retryTimer) clearTimeout(retryTimer);
  session = undefined;
  queueKey = undefined;
  rows = [];
  pending = [];
  durable.clear();
  timestamps.clear();
  rejected.clear();
  applyProjection?.([]);
  notify();
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  const response = await fetch(`/api/${path}`, {
    ...options, redirect: "manual", cache: "no-store", signal: controller.signal,
  }).finally(() => clearTimeout(timeout));
  if (!response.ok) throw new CloudError(response.type === "opaqueredirect" || response.status === 302 ? 401 : response.status);
  if (!response.headers.get("content-type")?.includes("application/json")) throw new CloudError(503);
  return response.json();
}

function project() {
  let view = rows;
  for (const op of pending) {
    if ("changes" in op && !rejected.has(op.id)) {
      try {
        view = applyChanges(view, op.changes);
      } catch (error) {
        if (!(error instanceof InvalidChange)) throw error;
      }
    }
  }
  applyProjection?.(view);
}

export async function connectCloud(projectRows: (rows: CloudRecord[]) => void) {
  const { rows: initial, queueKey: encodedKey, ...account } = await request<Bootstrap>("account");
  const key = await importQueueKey(encodedKey);
  let recovery: Operation[] = [];
  try { recovery = await readEdits(account.accountId, key); } catch {
    // The account is still readable when this browser blocks IndexedDB.
  }
  applyProjection = projectRows;
  session = account;
  queueKey = key;
  rows = initial;
  pending = recovery;
  recovery.forEach((edit) => durable.add(edit.id));
  failed = false;
  scheduleExpiration(account.expiresAt);
  project();
  notify();
  void syncCloud();
}

function submit(accountId: string, operation: Operation) {
  return request<{ workoutId: number | null }>("operations", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Workout-Account": accountId },
    body: JSON.stringify(operation),
  });
}

function scheduleExpiration(expiresAt: number) {
  if (expiryTimer) clearTimeout(expiryTimer);
  expiryTimer = setTimeout(lock, Math.max(0, expiresAt - Date.now()));
}

async function pull(account: NonNullable<typeof session>) {
  const current = await request<Bootstrap>("account");
  if (session !== account) return;
  if (current.accountId !== account.accountId) { lock(); return; }
  if (current.expiresAt !== account.expiresAt) {
    account.expiresAt = current.expiresAt;
    scheduleExpiration(account.expiresAt);
  }
  if (current.rows.length !== rows.length || changesBetween(rows, current.rows).length) snapshotRevision++;
  rows = current.rows;
  project();
}

export function syncCloud(): Promise<void> {
  if (busy) return busy;
  const account = session;
  if (!account || signingOut || starting) return Promise.resolve();
  if (retryTimer) clearTimeout(retryTimer);
  busy = (async () => {
    try {
      for (const op of [...pending]) {
        if (session !== account || signingOut) return;
        if (!durable.has(op.id) && queueKey) {
          await saveEdit(account.accountId, queueKey, op, timestamps.get(op.id) ?? Date.now());
          if (session !== account) return;
          durable.add(op.id);
        }
        if (session !== account || signingOut) return;
        if (rejected.has(op.id) || !durable.has(op.id)) continue;
        try {
          await submit(account.accountId, op);
        } catch (error) {
          if (error instanceof CloudError && error.status === 409 && "changes" in op &&
            op.changes.some((change) => change.kind !== "preferences" && change.kind !== "exercises")) {
            if (session === account) rejected.add(op.id);
            continue;
          }
          throw error;
        }
        await removeEdit(account.accountId, op.id);
        if (session !== account) return;
        pending = pending.filter((edit) => edit.id !== op.id);
        durable.delete(op.id);
        timestamps.delete(op.id);
        if ("changes" in op) {
          try { rows = applyChanges(rows, op.changes); } catch { /* Pull the authoritative state below. */ }
        }
      }
      await pull(account);
      failed = false;
    } catch (error) {
      if (session === account && error instanceof CloudError && [401, 403].includes(error.status)) lock(error.status);
      else if (session === account) {
        failed = true;
        if (navigator.onLine) retryTimer = setTimeout(() => { void syncCloud(); }, 5000);
      }
    } finally {
      busy = undefined;
      notify();
    }
  })();
  return busy;
}

export function queueChanges(changes: CloudRecord[]) {
  if (!changes.length) return;
  const account = session;
  const key = queueKey;
  if (!account || !key || signingOut) throw new CloudError(401);
  const operation: Operation = { id: crypto.randomUUID(), changes };
  const created = lastQueued = Math.max(Date.now(), lastQueued + 1);
  timestamps.set(operation.id, created);
  pending.push(operation);
  project();
  notify();
  persistence = persistence.then(async () => {
    try {
      await saveEdit(account.accountId, key, operation, created);
      if (session === account) durable.add(operation.id);
    } catch {
      if (session === account) failed = true;
    }
    notify();
  });
  void persistence.then(async () => {
    await busy;
    await syncCloud();
  });
}

export async function waitForLocalSave() {
  // Metadata mutations from one synchronous app action are collected in a microtask.
  await Promise.resolve();
  await persistence;
  return cloudCanLeave();
}

export async function discardRejectedEdits() {
  const account = session;
  if (!account) return;
  for (const edit of getRejectedEdits()) {
    await removeEdit(account.accountId, edit.id);
    if (session !== account) return;
    pending = pending.filter((item) => item.id !== edit.id);
    durable.delete(edit.id);
    timestamps.delete(edit.id);
    rejected.delete(edit.id);
  }
  project();
  notify();
}

export async function startCloudWorkout(start: Extract<Operation, { start: unknown }>["start"]) {
  const account = session;
  if (!account || !cloudCanEditPlan()) throw new CloudError(503);
  await persistence;
  await syncCloud();
  if (session !== account || hasPendingEdits()) throw new CloudError(503);
  starting = true;
  try {
    const { workoutId } = await submit(account.accountId, { id: crypto.randomUUID(), start });
    await pull(account);
    if (!workoutId || session !== account) throw new CloudError(401);
    notify();
    return workoutId;
  } finally {
    starting = false;
  }
}

// Keep the operation ID for a manual retry if the server committed but its response was lost.
let deletionRetry: { accountId: string; key: string; id: string } | undefined;

export async function deleteCloudPlan(planId: number, history: HistoryChoice, fingerprint: string) {
  const account = session;
  if (!account || !navigator.onLine || !cloudCanEditPlan()) throw new Error("Connect to delete this plan.");
  await persistence;
  await syncCloud();
  if (session !== account || failed || !cloudCanEditPlan() || hasPendingEdits()) {
    throw new Error("Sync your workouts before deleting this plan. Check Settings for unsynced edits.");
  }

  starting = true;
  const key = JSON.stringify([planId, history, fingerprint]);
  if (deletionRetry?.accountId !== account.accountId || deletionRetry.key !== key) {
    deletionRetry = { accountId: account.accountId, key, id: crypto.randomUUID() };
  }
  let committed = false;
  try {
    const hash = await cloudDeletionFingerprint(fingerprint);
    await submit(account.accountId, { id: deletionRetry.id, deletePlan: { planId, history, fingerprint: hash } });
    deletionRetry = undefined;
    committed = true;
    if (session === account) {
      // The server has committed. Project the result even if the next pull is offline.
      if (rows.some((row) => row.kind === "workoutPlans" && row.key === String(planId))) {
        rows = applyPlanDeletion(rows, planId, history);
        rows.push({ kind: "deletedPlans", key: String(planId), value: { id: planId } });
        snapshotRevision++;
        project();
        notify();
      }
    }
  } catch (error) {
    if (error instanceof CloudError && error.status === 409) {
      deletionRetry = undefined;
      await pull(account);
      notify();
      throw new PlanDeletionChanged();
    }
    throw error;
  } finally {
    starting = false;
    if (committed && session === account) void syncCloud();
  }
}

export async function exportCloud() {
  await persistence;
  await syncCloud();
  if (!session || hasPendingEdits()) throw new CloudError(503);
  return request("export", { headers: { "X-Workout-Account": session.accountId } });
}

export async function signOutCloud(discard: boolean) {
  const account = session;
  if (!account) return;
  if (!navigator.onLine) throw new Error("Reconnect to sign out of Google Access.");
  await persistence;
  if (!discard) await syncCloud();
  signingOut = true;
  try {
    await persistence;
    await busy;
    if (!discard && hasPendingEdits()) throw new CloudError(503);
    if (queueKey) {
      const saved = await readEdits(account.accountId, queueKey);
      if (!discard && saved.length) throw new Error("Sync the other open workout tab or discard pending edits.");
      for (const edit of saved) await removeEdit(account.accountId, edit.id);
    }
    try {
      localStorage.setItem("workout-cloud-sign-out", crypto.randomUUID());
    } catch {
      // Access logout still clears the server session if localStorage is blocked.
    }
    lock();
    location.assign("/cdn-cgi/access/logout");
  } finally {
    signingOut = false;
  }
}

export function watchCloud() {
  const refresh = () => {
    if (session && session.expiresAt <= Date.now()) lock();
    else if (!document.hidden) void syncCloud();
  };
  const warnUnsaved = (event: BeforeUnloadEvent) => {
    if (pending.some((edit) => !durable.has(edit.id))) {
      event.preventDefault();
      event.returnValue = "";
    }
  };
  const onStorage = (event: StorageEvent) => { if (event.key === "workout-cloud-sign-out") lock(); };
  window.addEventListener("beforeunload", warnUnsaved);
  window.addEventListener("online", refresh);
  window.addEventListener("focus", refresh);
  window.addEventListener("pageshow", refresh);
  window.addEventListener("storage", onStorage);
  document.addEventListener("visibilitychange", refresh);
  return () => {
    window.removeEventListener("beforeunload", warnUnsaved);
    window.removeEventListener("online", refresh);
    window.removeEventListener("focus", refresh);
    window.removeEventListener("pageshow", refresh);
    window.removeEventListener("storage", onStorage);
    document.removeEventListener("visibilitychange", refresh);
  };
}

export function changesBetween(previous: CloudRecord[], next: CloudRecord[]) {
  const old = new Map(previous.map((row) => [recordKey(row), row]));
  return next.filter((row) => JSON.stringify(old.get(recordKey(row))?.value) !== JSON.stringify(row.value));
}
