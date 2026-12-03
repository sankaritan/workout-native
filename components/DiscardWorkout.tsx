import { Pressable, Text } from "react-native";
import { getCloudAccount, waitForLocalSave } from "@/lib/cloud/client";
import { closeWorkout } from "@/lib/cloud/workout";
import { showAlert } from "@/lib/utils/alert";

export function DiscardWorkout({ id, onDiscard }: { id: number | null; onDiscard: () => void }) {
  if (!id || !getCloudAccount()) return null;
  return (
    <Pressable accessibilityRole="button" className="self-start px-4 py-3" onPress={() => {
      showAlert("Discard workout?", "This removes the in-progress workout and its sets from your account.", [
        { text: "Cancel", style: "cancel" },
        { text: "Discard workout", style: "destructive", onPress: async () => {
          closeWorkout(id, true);
          if (await waitForLocalSave()) onDiscard();
          else showAlert("Couldn’t save", "Retry sync before leaving.");
        } },
      ]);
    }}>
      <Text className="text-text-muted">Discard workout</Text>
    </Pressable>
  );
}
