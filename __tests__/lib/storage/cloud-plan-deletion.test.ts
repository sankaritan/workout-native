/** @jest-environment node */

import { connectCloud, deleteCloudPlan, syncCloud } from "@/lib/cloud/client";
import type { CloudRecord, Operation } from "@/lib/cloud/model";
import { previewPlanDeletion } from "@/lib/storage/plan-deletion";

jest.mock("react-native", () => ({ Platform: { OS: "web" } }));
jest.mock("@/lib/cloud/queue", () => ({
  importQueueKey: async () => ({}),
  readEdits: async () => [],
}));

test("offline deletion keeps the plan visible and a lost response can be retried with the same operation ID", async () => {
  jest.useFakeTimers();
  let online = true;
  const previousOnline = Object.getOwnPropertyDescriptor(navigator, "onLine");
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
  let serverRows: CloudRecord[] = [
    { kind: "workoutPlans", key: "1", value: { id: 1, name: "Practice plan" } },
  ];
  let currentRows: CloudRecord[] = [];
  const requests: Operation[] = [];
  const network = jest.spyOn(globalThis, "fetch").mockImplementation(async (_, options) => {
    if (!online) throw new TypeError("Connection lost");
    if (options?.method !== "POST") return Response.json({
      accountId: "fictional-account", expiresAt: Date.now() + 3600_000, rows: serverRows,
    });
    requests.push(JSON.parse(String(options.body)));
    if (requests.length === 1) {
      // The server committed, then the phone lost the connection before receiving the receipt.
      serverRows = [{ kind: "deletedPlans", key: "1", value: { id: 1 } }];
      online = false;
      throw new TypeError("Connection lost");
    }
    return Response.json({ workoutId: null });
  });

  try {
    await connectCloud((rows) => { currentRows = rows; });
    await syncCloud();
    const preview = previewPlanDeletion(currentRows, 1)!;

    online = false;
    await expect(deleteCloudPlan(1, "keep", preview.fingerprint)).rejects.toThrow("Connect");
    expect(requests).toEqual([]);
    expect(previewPlanDeletion(currentRows, 1)).toEqual(preview);

    online = true;
    await expect(deleteCloudPlan(1, "keep", preview.fingerprint)).rejects.toThrow("Connection lost");
    expect(previewPlanDeletion(currentRows, 1)).toEqual(preview);

    online = true;
    await deleteCloudPlan(1, "keep", preview.fingerprint);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
    expect(previewPlanDeletion(currentRows, 1)).toBeNull();
    await syncCloud();
  } finally {
    network.mockRestore();
    if (previousOnline) Object.defineProperty(navigator, "onLine", previousOnline);
    else Reflect.deleteProperty(navigator, "onLine");
    jest.useRealTimers();
  }
});
