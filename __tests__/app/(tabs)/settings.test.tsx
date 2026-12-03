import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import SettingsScreen from "@/app/(tabs)/settings";
import { getCloudAccount } from "@/lib/cloud/client";
import { seedExercises, seedMockWorkoutHistory, seedTestWorkoutPlan } from "@/lib/storage/seed-data";
import { resetStorage } from "@/lib/storage/storage";
import { showAlert, type AlertButton } from "@/lib/utils/alert";

jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock("@/lib/cloud/catalog", () => ({ exerciseCatalog: [] }));
jest.mock("@/lib/cloud/client", () => ({
  getCloudAccount: jest.fn(),
  getRejectedEdits: () => [],
  hasPendingEdits: () => false,
  syncLabel: () => "Synced",
  useCloudRevision: jest.fn(),
}));
jest.mock("@/lib/backup/export", () => ({ exportBackup: jest.fn() }));
jest.mock("@/lib/storage/storage", () => ({
  getCloudPreferences: () => ({ unit_preference: "kg" }),
  resetStorage: jest.fn(),
}));
jest.mock("@/lib/storage/seed-data", () => ({
  seedExercises: jest.fn(),
  seedMockWorkoutHistory: jest.fn(),
  seedTestWorkoutPlan: jest.fn(),
}));
jest.mock("@/lib/utils/alert", () => ({ showAlert: jest.fn() }));

const originalDev = __DEV__;

beforeEach(() => {
  jest.clearAllMocks();
  Reflect.set(globalThis, "__DEV__", true);
  jest.mocked(getCloudAccount).mockReturnValue(undefined);
  jest.mocked(resetStorage).mockImplementation(async (initialize?: () => void) => {
    initialize?.();
  });
});

afterEach(() => {
  Reflect.set(globalThis, "__DEV__", originalDev);
});

function confirmAction(label: string) {
  fireEvent.press(screen.getByRole("button", { name: label }));
  expect(resetStorage).not.toHaveBeenCalled();
  const buttons: AlertButton[] | undefined = jest.mocked(showAlert).mock.lastCall?.[2];
  const confirm = buttons?.find((button) => button.style !== "cancel");
  expect(confirm?.onPress).toBeDefined();
  confirm?.onPress?.();
}

it("replaces local development data with the sample plan and history after confirmation", async () => {
  render(<SettingsScreen />);
  confirmAction("Seed sample data");
  await waitFor(() => expect(screen.getByText("Sample plan and workout history added.")).toBeTruthy());
  expect(seedExercises).toHaveBeenCalledTimes(1);
  expect(seedTestWorkoutPlan).toHaveBeenCalledTimes(1);
  expect(seedMockWorkoutHistory).toHaveBeenCalledTimes(1);
});

it("clears the local workout data and restores the exercise catalog after confirmation", async () => {
  render(<SettingsScreen />);
  confirmAction("Clear local data");
  await waitFor(() => expect(screen.getByText("Local workout data cleared.")).toBeTruthy());
  expect(seedExercises).toHaveBeenCalledTimes(1);
  expect(seedTestWorkoutPlan).not.toHaveBeenCalled();
  expect(seedMockWorkoutHistory).not.toHaveBeenCalled();
});

it("hides the local controls in a production build", () => {
  Reflect.set(globalThis, "__DEV__", false);
  render(<SettingsScreen />);
  expect(screen.queryByRole("button", { name: "Seed sample data" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Clear local data" })).toBeNull();
});

it("hides the local controls when a cloud account is present", () => {
  jest.mocked(getCloudAccount).mockReturnValue({
    accountId: "fixture", email: "runner.test@gmail.com", expiresAt: 0,
  });
  render(<SettingsScreen />);
  expect(screen.queryByRole("button", { name: "Seed sample data" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Clear local data" })).toBeNull();
});
