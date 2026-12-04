import { useRef, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { MaterialIcons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { deleteWorkoutPlan, getPlanDeletionPreview } from "@/lib/storage/storage";
import { PlanDeletionChanged, type HistoryChoice, type PlanDeletionPreview } from "@/lib/storage/plan-deletion";
import { cn } from "@/lib/utils/cn";

const danger = "#fca5a5";

function workoutDates(first: string, last: string) {
  const format = (date: string) => new Date(date).toLocaleDateString(undefined, {
    month: "short", day: "numeric", year: "numeric",
  });
  const start = format(first);
  const end = format(last);
  return start === end ? start : `${start} – ${end}`;
}

export function DeletePlanControl({ planId, onDeleted }: {
  planId: number;
  onDeleted: (history: HistoryChoice | "none") => void;
}) {
  const [visible, setVisible] = useState(false);
  const [preview, setPreview] = useState<PlanDeletionPreview | null>(null);
  const [choice, setChoice] = useState<HistoryChoice | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState("");
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();

  async function open() {
    setPreview(null);
    setChoice(null);
    setAcknowledged(false);
    setError("");
    setVisible(true);
    try {
      const current = await getPlanDeletionPreview(planId);
      setPreview(current);
      if (!current) setError("This plan has already been deleted.");
    } catch {
      setError("Couldn’t load the plan details. Close this sheet and try again.");
    }
  }

  function dismiss() {
    if (!submitting.current) setVisible(false);
  }

  const needsChoice = Boolean(preview?.completedCount);
  const history = needsChoice ? choice : "keep";
  const canSubmit = Boolean(preview && history && acknowledged && !busy);

  async function confirm() {
    if (!preview || !history || !acknowledged || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await deleteWorkoutPlan(planId, history, preview.fingerprint);
      setVisible(false);
      onDeleted(needsChoice ? history : "none");
    } catch (failure) {
      if (failure instanceof PlanDeletionChanged) {
        setChoice(null);
        setAcknowledged(false);
        try {
          const current = await getPlanDeletionPreview(planId);
          setPreview(current);
          setError(current ? failure.message : "This plan has already been deleted.");
        } catch {
          setPreview(null);
          setError("Couldn’t refresh the plan details. Close this sheet and try again.");
        }
      } else {
        setError(failure instanceof Error ? failure.message : "Couldn’t delete the plan. Try again.");
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Delete plan"
        onPress={() => void open()}
        className="mt-6 min-h-[48px] flex-row items-center gap-3 rounded-xl border border-white/10 px-4 py-3 active:bg-white/5"
      >
        <MaterialIcons aria-hidden name="delete-outline" size={21} color={danger} />
        <Text className="flex-1 font-semibold text-red-300">Delete plan</Text>
        <MaterialIcons aria-hidden name="chevron-right" size={20} color={danger} />
      </Pressable>

      <Modal
        transparent
        visible={visible}
        animationType="fade"
        onRequestClose={dismiss}
        accessibilityLabel="Delete workout plan"
      >
        <View className="flex-1 justify-end items-center bg-black/70">
          <Pressable
            accessible={false}
            importantForAccessibility="no"
            focusable={false}
            style={StyleSheet.absoluteFill}
            onPress={dismiss}
          />
          <View
            accessibilityViewIsModal
            aria-labelledby="delete-plan-heading"
            className="w-full max-w-lg overflow-hidden rounded-t-3xl border border-white/10 bg-surface-dark"
            style={{ maxHeight: Math.max(0, height - insets.top - 8) }}
          >
            <ScrollView
              style={{ flexGrow: 0 }}
              contentContainerStyle={{
                paddingTop: 16, paddingBottom: 16 + insets.bottom,
                paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right,
              }}
            >
              <View className="flex-row items-center gap-3">
                <View className="rounded-lg bg-red-500/10 p-1.5">
                  <MaterialIcons aria-hidden name="delete-outline" size={23} color={danger} />
                </View>
                <Text nativeID="delete-plan-heading" accessibilityRole="header" className="flex-1 text-xl font-bold text-white">
                  Delete workout plan
                </Text>
              </View>
              {preview && (
                <>
                  <Text className="mt-3 text-base font-semibold text-white">{preview.name}</Text>
                  <Text className="mt-1 text-sm leading-5 text-gray-300">
                    Removes {preview.sessionCount} planned {preview.sessionCount === 1 ? "session" : "sessions"}.
                    {" "}Unfinished workouts and their logged sets will be discarded.
                  </Text>

                  {needsChoice && (
                    <View className="mt-3 gap-2">
                      <View>
                        <Text className="text-sm font-semibold text-white">
                          {preview.completedCount} completed {preview.completedCount === 1 ? "workout" : "workouts"}
                        </Text>
                        {preview.firstCompleted && preview.lastCompleted && (
                          <Text className="text-sm text-gray-300">
                            {workoutDates(preview.firstCompleted, preview.lastCompleted)}
                          </Text>
                        )}
                      </View>
                      <Text className="text-sm leading-5 text-gray-300">
                        This is your only chance to erase this plan’s history.
                      </Text>
                      <View accessibilityRole="radiogroup" accessibilityLabel="Completed workout history" className="gap-2">
                        {(["keep", "erase"] as const).map((option) => (
                          <Pressable
                            key={option}
                            accessibilityRole="radio"
                            accessibilityLabel={option === "erase" ? "Erase completed workouts" : "Keep completed workouts"}
                            accessibilityState={{ checked: choice === option, disabled: busy }}
                            disabled={busy}
                            onPress={() => {
                              if (choice === option) return;
                              setChoice(option);
                              setAcknowledged(false);
                            }}
                            className={cn(
                              "min-h-[44px] flex-row items-center gap-3 rounded-xl border px-3 py-2",
                              choice === option ? "border-white/40 bg-white/10" : "border-white/10",
                            )}
                          >
                            <MaterialIcons
                              aria-hidden
                              name={choice === option ? "radio-button-checked" : "radio-button-unchecked"}
                              size={20}
                              color={option === "erase" ? danger : "#e5e7eb"}
                            />
                            <Text className={cn("flex-1 text-sm font-semibold", option === "erase" ? "text-red-300" : "text-white")}>
                              {option === "erase" ? "Erase completed workouts" : "Keep completed workouts"}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    </View>
                  )}

                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: acknowledged, disabled: !history || busy }}
                    disabled={!history || busy}
                    onPress={() => setAcknowledged(!acknowledged)}
                    className={cn("mt-3 min-h-[44px] flex-row items-center gap-3 px-1 py-2", !history && "opacity-70")}
                  >
                    <MaterialIcons
                      aria-hidden
                      name={acknowledged ? "check-box" : "check-box-outline-blank"}
                      size={22} color={danger}
                    />
                    <Text className="flex-1 text-sm leading-5 text-gray-200">
                      {choice === "erase"
                        ? "I understand this permanently erases these workouts from History and exercise progress."
                        : "I understand this deletion can’t be undone."}
                    </Text>
                  </Pressable>
                </>
              )}
              {error ? (
                <Text accessibilityRole="alert" className="mt-2 text-sm leading-5 text-red-300">{error}</Text>
              ) : null}
              <View className="mt-3 gap-2">
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !canSubmit, busy }}
                  disabled={!canSubmit}
                  onPress={() => void confirm()}
                  className={cn(
                    "min-h-[44px] items-center justify-center rounded-xl px-4 py-2",
                    canSubmit ? "bg-red-700 active:bg-red-800" : "bg-white/10",
                  )}
                >
                  <Text className={cn("text-center font-bold", canSubmit ? "text-white" : "text-gray-400")}>
                    {busy ? "Deleting…" : choice === "erase" ? "Delete plan and history" : "Delete plan"}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: busy }}
                  disabled={busy}
                  onPress={dismiss}
                  className="min-h-[44px] items-center justify-center rounded-xl border border-white/10 px-4 py-2 active:bg-white/5"
                >
                  <Text className="text-center font-semibold text-white">Cancel</Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}
