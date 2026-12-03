import AsyncStorage from "@react-native-async-storage/async-storage";
import { clearLegacyWorkoutData } from "@/lib/storage/storage";

test("fresh start clears only legacy app storage and runs once", async () => {
  const marker = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (key: string) => marker.get(key), setItem: (key: string, value: string) => marker.set(key, value) },
  });

  const data = new Map([
    ["workout_plans", "[]"], ["@workout_app:strava_sync_outbox", "[]"], ["another-app", "preserve"],
  ]);
  const read = jest.spyOn(AsyncStorage, "multiGet").mockImplementation(async (keys) =>
    keys.map((key) => [key, data.get(key) ?? null]));
  const remove = jest.spyOn(AsyncStorage, "multiRemove").mockImplementation(async (keys) => {
    keys.forEach((key) => { data.delete(key); });
  });

  try {
    expect(await clearLegacyWorkoutData()).toBe(true);
    expect([...data]).toEqual([["another-app", "preserve"]]);
    expect(await clearLegacyWorkoutData()).toBe(false);
    expect(remove).toHaveBeenCalledTimes(1);
  } finally {
    read.mockRestore();
    remove.mockRestore();
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});
