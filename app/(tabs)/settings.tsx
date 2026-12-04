import { exerciseCatalog } from "@/lib/cloud/catalog";
import { useState } from "react";
import { Pressable, ScrollView, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CloudStatus } from "@/components/CloudStatus";
import {
  discardRejectedEdits, exportCloud, getCloudAccount, getRejectedEdits, hasPendingEdits,
  signOutCloud, syncCloud, useCloudRevision,
} from "@/lib/cloud/client";
import { exportBackup } from "@/lib/backup/export";
import { seedExercises, seedMockWorkoutHistory, seedTestWorkoutPlan } from "@/lib/storage/seed-data";
import { getCloudPreferences, resetStorage, setCloudPreferences } from "@/lib/storage/storage";
import { showAlert } from "@/lib/utils/alert";

function download(data: unknown, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [localNotice, setLocalNotice] = useState("");
  useCloudRevision();
  const account = getCloudAccount();
  const rejected = getRejectedEdits();
  const { unit_preference: unit } = getCloudPreferences();

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      showAlert("Couldn’t complete the action", error instanceof Error ? error.message : "Try again.");
    } finally {
      setBusy(false);
    }
  }

  function confirm(title: string, message: string, action: () => Promise<unknown>, label: string) {
    showAlert(title, message, [
      { text: "Cancel", style: "cancel" },
      { text: label, onPress: () => void run(action) },
    ]);
  }

  function confirmLocalReset(seedSample: boolean) {
    if (!__DEV__ || getCloudAccount()) return;
    const label = seedSample ? "Seed sample data" : "Clear local data";
    confirm(
      seedSample ? "Replace local workouts with sample data?" : "Clear local workout data?",
      "This removes the workout plans, custom exercises, and history saved by this development build.",
      async () => {
        if (!__DEV__ || getCloudAccount()) return;
        setLocalNotice("");
        await resetStorage(() => {
          seedExercises();
          if (seedSample) {
            seedTestWorkoutPlan();
            seedMockWorkoutHistory();
          }
        });
        setLocalNotice(seedSample ? "Sample plan and workout history added." : "Local workout data cleared.");
      },
      label,
    );
  }

  return (
    <ScrollView className="flex-1 bg-background-dark" contentContainerStyle={{
      paddingTop: insets.top + 20, paddingBottom: insets.bottom + 24, paddingHorizontal: 20, gap: 12,
    }}>
      <Text className="text-3xl font-bold text-white">Settings</Text>
      {account && <>
        <Text className="text-white font-semibold">Google account</Text>
        <Text selectable className="text-text-muted">{account.email}</Text>
        <CloudStatus />
        <SettingsButton disabled={busy} label="Sync now" onPress={() => void run(syncCloud)} />
        <SettingsButton disabled={busy} label={`Weight unit · ${unit}`}
          onPress={() => void run(async () => {
            setCloudPreferences({ unit_preference: unit === "kg" ? "lbs" : "kg" });
          })} />
      </>}
      <SettingsButton disabled={busy} label="Export workout data" onPress={() => void run(async () => {
        if (account) download({ data: await exportCloud(), exerciseCatalog }, "workout-data.json");
        else await exportBackup();
      })} />
      {__DEV__ && !account && <>
        <Text className="text-white font-semibold">Development data</Text>
        <SettingsButton disabled={busy} label="Seed sample data" onPress={() => confirmLocalReset(true)} />
        <SettingsButton disabled={busy} label="Clear local data" onPress={() => confirmLocalReset(false)} />
        {localNotice && <Text accessibilityLiveRegion="polite" className="text-text-muted">{localNotice}</Text>}
      </>}
      {rejected.length > 0 && <>
        <Text className="text-text-muted">
          A workout may have closed or a plan may have been deleted before these edits synced. You can save a copy before discarding them.
        </Text>
        <SettingsButton disabled={busy} label="Download unsynced edits"
          onPress={() => download(rejected, "unsynced-workout-edits.json")} />
        <SettingsButton disabled={busy} label="Discard rejected edits"
          onPress={() => confirm("Discard rejected edits?", "This removes the rejected edits from this phone.",
            discardRejectedEdits, "Discard")} />
      </>}
      {account && <>
        <SettingsButton disabled={busy} label="Sync and sign out" onPress={() => confirm(
          "Sign out?", "This also signs you out of other Cloudflare Access apps in this organization.",
          () => signOutCloud(false), "Sign out",
        )} />
        {hasPendingEdits() && <SettingsButton disabled={busy} label="Discard pending edits and sign out"
          onPress={() => confirm("Discard edits and sign out?",
            "Edits still pending on this phone will be lost. This also signs you out of other Cloudflare Access apps in this organization.",
            () => signOutCloud(true), "Discard and sign out")} />}
      </>}
    </ScrollView>
  );
}

function SettingsButton({ label, onPress, disabled }: {
  label: string; onPress: () => void; disabled: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
      className="bg-surface-dark rounded-xl px-4 py-4 border border-white/10 disabled:opacity-50">
      <Text className="text-white font-semibold">{label}</Text>
    </Pressable>
  );
}
