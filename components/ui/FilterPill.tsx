/**
 * FilterPill Component
 * Reusable filter chip for muscle group and exercise filtering
 */

import React from "react";
import { Pressable, Text } from "react-native";
import { cn } from "@/lib/utils/cn";

interface FilterPillProps {
  label: string;
  accessibilityLabel?: string;
  selected: boolean;
  onToggle: () => void;
}

export function FilterPill({ label, accessibilityLabel, selected, onToggle }: FilterPillProps) {
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected }}
      className={cn(
        "px-4 py-2 rounded-full",
        selected
          ? "bg-primary"
          : "bg-surface-dark border border-gray-600"
      )}
    >
      <Text
        className={cn(
          "text-sm font-semibold",
          selected ? "text-background-dark" : "text-gray-400"
        )}
      >
        {label}
      </Text>
    </Pressable>
  );
}
