import { getCloudAccount, syncCloud, useCloudRevision } from "@/lib/cloud/client";
import { CloudStatus } from "@/components/CloudStatus";
/**
 * Main Dashboard Screen
 * Routes to appropriate dashboard view based on user's workout plans
 */

import React, { useState, useEffect } from "react";
import { View, ActivityIndicator, Pressable, Text } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  getAllWorkoutPlans,
  getAllCompletedSessions,
  isStorageInitialized,
} from "@/lib/storage/storage";
import type { WorkoutPlan } from "@/lib/storage/types";
import EmptyStateDashboard from "@/components/EmptyStateDashboard";
import PlansListDashboard from "@/components/PlansListDashboard";

export default function HomeScreen() {
  const insets = useSafeAreaInsets();
  const cloudRevision = useCloudRevision();
  const [plans, setPlans] = useState<WorkoutPlan[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    loadPlans();
  }, [cloudRevision]);

  // Reload data when screen comes into focus (e.g., after creating a new plan)
  useFocusEffect(
    React.useCallback(() => {
      loadPlans();
      if (getCloudAccount()) void syncCloud();
    }, [])
  );

  const loadPlans = () => {
    try {
      // Check if storage is ready
      if (!isStorageInitialized()) {
        console.log("Storage not initialized yet");
        setIsLoading(false);
        return;
      }

      // Get all workout plans
      const allPlans = getAllWorkoutPlans();
      setPlans(allPlans);

      setIsLoading(false);
    } catch (error) {
      console.error("Failed to load workout plans:", error);
      setIsLoading(false);
    }
  };

  if (isLoading) {
    return (
      <View className="flex-1 bg-background-dark items-center justify-center w-full">
        <ActivityIndicator size="large" color="#13ec6d" />
      </View>
    );
  }

  // Empty state - no workout plans exist
  if (plans.length === 0) {
    return <EmptyStateDashboard />;
  }

  // Plans exist - show plans list dashboard
  if (!getCloudAccount()) return <PlansListDashboard plans={plans} />;
  const latest = getAllCompletedSessions().find((session) => session.completed_at === null);
  return (
    <View className="flex-1 bg-background-dark">
      {latest && (
        <Pressable accessibilityRole="button" className="mx-4 mt-3 rounded-xl bg-primary p-3" onPress={() =>
          router.push((latest.session_type === "single" ? `/single-session/${latest.id}` :
            `/session/${latest.session_template_id}`) as never)}>
          <Text className="font-bold text-background-dark text-center">Resume workout</Text>
        </Pressable>
      )}
      <CloudStatus />
      <PlansListDashboard plans={plans} />
    </View>
  );
}
