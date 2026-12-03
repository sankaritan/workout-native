/**
 * Add Exercise Screen
 * Unified full-screen picker to add exercises with muscle group filters
 */

import React, { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { getExerciseById, insertExercise } from "@/lib/storage/storage";
import { cloudCanEditPlan, waitForLocalSave } from "@/lib/cloud/client";
import { showAlert } from "@/lib/utils/alert";
import { FilterPill } from "@/components/ui/FilterPill";
import { router } from "expo-router";
import { useWizard } from "@/lib/wizard-context";
import { ExercisePickerScreen, MUSCLE_GROUPS } from "@/components/ExercisePickerScreen";
import type { Exercise, MuscleGroup } from "@/lib/storage/types";

// Maximum total exercises
const MAX_EXERCISES = 20;

export default function AddExerciseScreen() {
  const { state, updateState } = useWizard();

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [group, setGroup] = useState<MuscleGroup>();
  const [saving, setSaving] = useState(false);
  const customExercises = state.customExercises || [];

  // Check if at max limit
  const isAtMaxLimit = customExercises.length >= MAX_EXERCISES;


  /**
   * Handle exercise selection - add and go back
   */
  const handleSelectExercise = (exercise: Exercise) => {
    if (isAtMaxLimit) return;

    // Add to flat array
    const updated = [...customExercises, exercise];
    updateState({ customExercises: updated });
    router.back();
  };

  /**
   * Handle close button press
   */
  const handleClose = () => {
    router.back();
  };

  async function createExercise() {
    if (!name.trim() || !group || saving || isAtMaxLimit) return;
    if (!cloudCanEditPlan()) {
      showAlert("Connect to save your exercise");
      return;
    }
    setSaving(true);
    try {
      const id = insertExercise({
        name: name.trim(), muscle_group: group, muscle_groups: [group],
        equipment_required: null, description: null, priority: 3,
      });
      if (!await waitForLocalSave()) {
        showAlert("Couldn’t save your exercise", "Check sync and try again.");
        return;
      }
      const exercise = getExerciseById(id);
      if (exercise) handleSelectExercise(exercise);
    } catch {
      showAlert("Couldn’t save your exercise", "Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ExercisePickerScreen
      action={!isAtMaxLimit && (
        <View className="mb-4 gap-3">
          <Pressable accessibilityRole="button" onPress={() => setCreating(!creating)}>
            <Text className="text-primary font-semibold py-2">
              {creating ? "Cancel custom exercise" : "Create custom exercise"}
            </Text>
          </Pressable>
          {creating && <>
            <TextInput className="bg-surface-dark text-white rounded-lg p-3"
              accessibilityLabel="Exercise name" placeholder="Exercise name" placeholderTextColor="#9ca3af"
              maxLength={80} value={name} onChangeText={setName} />
            <Text className="text-text-muted">Primary muscle group</Text>
            <View className="flex-row flex-wrap gap-2">
              {MUSCLE_GROUPS.map((muscle) => (
                <FilterPill key={muscle} label={muscle} accessibilityLabel={`Primary muscle: ${muscle}`} selected={group === muscle} onToggle={() => setGroup(muscle)} />
              ))}
            </View>
            <Pressable accessibilityRole="button" className="bg-primary p-3 rounded-lg disabled:opacity-50"
              disabled={!name.trim() || !group || saving} onPress={() => void createExercise()}>
              <Text className="font-bold text-background-dark text-center">Save and add</Text>
            </Pressable>
          </>}
        </View>
      )}
      title="Add Exercise"
      subtitle={`${customExercises.length}/${MAX_EXERCISES} exercises selected`}
      equipment={state.equipment}
      excludedExerciseIds={customExercises.map((exercise) => exercise.id)}
      maxLimitReached={isAtMaxLimit}
      maxLimitTitle={`Maximum of ${MAX_EXERCISES} exercises reached.`}
      maxLimitDescription="Remove an exercise to add a new one."
      onSelectExercise={handleSelectExercise}
      onClose={handleClose}
    />
  );
}
