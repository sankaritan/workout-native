import { Text } from "react-native";
import { getCloudAccount, syncLabel, useCloudRevision } from "@/lib/cloud/client";

export function CloudStatus() {
  useCloudRevision();
  if (!getCloudAccount()) return null;
  return <Text accessibilityLiveRegion="polite" className="text-text-muted text-sm px-4 py-2">{syncLabel()}</Text>;
}
