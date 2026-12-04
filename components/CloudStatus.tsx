import { MaterialIcons } from "@expo/vector-icons";
import { Text, View } from "react-native";
import { getCloudAccount, syncLabel, useCloudRevision } from "@/lib/cloud/client";

export function CloudStatus({ showSyncedIcon = false }: { showSyncedIcon?: boolean }) {
  useCloudRevision();
  if (!getCloudAccount()) return null;

  const label = syncLabel();

  return (
    <View className="flex-row items-center gap-2 px-4 py-2">
      {showSyncedIcon && label === "Synced" && (
        <MaterialIcons name="cloud-done" size={18} color="#9db9a8" aria-hidden />
      )}
      <Text accessibilityLiveRegion="polite" className="shrink text-text-muted text-sm">{label}</Text>
    </View>
  );
}
