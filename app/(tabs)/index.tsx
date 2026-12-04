import { getCloudAccount, syncCloud, useCloudRevision } from "@/lib/cloud/client";
import { CloudStatus } from "@/components/CloudStatus";
/**
 * Main Dashboard Screen
 * Routes to appropriate dashboard view based on user's workout plans
 */

import React, { useState, useEffect } from "react";
import { View, ActivityIndicator, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import {
  getAllWorkoutPlans,
  isStorageInitialized,
} from "@/lib/storage/storage";
import type { WorkoutPlan } from "@/lib/storage/types";
import EmptyStateDashboard from "@/components/EmptyStateDashboard";
import PlansListDashboard from "@/components/PlansListDashboard";

export default function HomeScreen() {
  const cloudRevision = useCloudRevision();
  const [plans, setPlans] = useState<WorkoutPlan[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const { planDeleted } = useLocalSearchParams<{ planDeleted?: string }>();
  const [notice, setNotice] = useState("");
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (planDeleted !== "keep" && planDeleted !== "erase" && planDeleted !== "none") return;
    setNotice(planDeleted === "keep" ? "Plan deleted. Completed workouts kept." :
      planDeleted === "erase" ? "Plan and completed workouts deleted." : "Plan deleted.");
    router.setParams({ planDeleted: undefined });
  }, [planDeleted]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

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

  return (
    <View className="flex-1 bg-background-dark">
      {notice ? (
        <View className="px-4" style={{ paddingTop: insets.top + 8 }}>
          <Text accessibilityRole="alert" className="rounded-xl border border-primary/30 bg-primary/10 px-4 py-3 text-white">
            {notice}
          </Text>
        </View>
      ) : null}
      {plans.length ? (
        <>
          {getCloudAccount() ? <CloudStatus showSyncedIcon /> : null}
          <PlansListDashboard plans={plans} />
        </>
      ) : <EmptyStateDashboard />}
    </View>
  );
}
