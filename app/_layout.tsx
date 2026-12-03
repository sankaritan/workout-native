import { seedExercises } from "@/lib/storage/seed-data";
import { exerciseCatalog } from "@/lib/cloud/catalog";
import { clearLegacyWorkoutData, initStorage, projectCloudStorage } from "@/lib/storage/storage";
import { CloudError, cloudEnabled, connectCloud, getCloudAccount, getCloudLockStatus, useCloudRevision, watchCloud } from "@/lib/cloud/client";
import { Pressable, Text, View } from "react-native";
import { MaterialIcons } from "@expo/vector-icons";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useFonts } from "expo-font";
import { useEffect, useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";

import "../global.css";

export {
  // Catch any errors thrown by the Layout component.
  ErrorBoundary
} from "expo-router";

export const unstable_settings = {
  initialRouteName: "(tabs)",
};

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [storageReady, setStorageReady] = useState(false);
  const [error, setError] = useState<CloudError>();
  const [attempt, setAttempt] = useState(0);
  const [freshStart, setFreshStart] = useState(false);
  useCloudRevision();
  const needsAccount = cloudEnabled;
  const [fontsLoaded, fontError] = useFonts({
    Lexend_300Light: require("../assets/fonts/Lexend_300Light.ttf"),
    Lexend_400Regular: require("../assets/fonts/Lexend_400Regular.ttf"),
    Lexend_500Medium: require("../assets/fonts/Lexend_500Medium.ttf"),
    Lexend_600SemiBold: require("../assets/fonts/Lexend_600SemiBold.ttf"),
    Lexend_700Bold: require("../assets/fonts/Lexend_700Bold.ttf"),
    NotoSans_400Regular: require("../assets/fonts/NotoSans_400Regular.ttf"),
    NotoSans_500Medium: require("../assets/fonts/NotoSans_500Medium.ttf"),
    NotoSans_700Bold: require("../assets/fonts/NotoSans_700Bold.ttf"),
    // Cloudflare Pages excludes exported assets under node_modules. Load the
    // local copy under Expo's icon font family before mounting the screens.
    [MaterialIcons.getFontFamily()]: require("../assets/fonts/MaterialIcons.ttf"),
  });

  // Expo Router uses Error Boundaries to catch errors in the navigation tree.
  useEffect(() => {
    if (fontError) throw fontError;
  }, [fontError]);

  useEffect(() => {
    let active = true;
    async function setupStorage() {
      try {
        if (needsAccount) {
          await connectCloud((rows) => projectCloudStorage(rows, exerciseCatalog));
          if (await clearLegacyWorkoutData() && active) setFreshStart(true);
        } else {
          await initStorage();
          seedExercises();
        }
        if (active) setStorageReady(true);
      } catch (cause) {
        if (active) setError(cause instanceof CloudError ? cause : new CloudError(503));
      }
    }
    void setupStorage();
    const unwatch = needsAccount ? watchCloud() : undefined;
    return () => { active = false; unwatch?.(); };
  }, [attempt, needsAccount]);

  useEffect(() => {
    if (fontsLoaded) void SplashScreen.hideAsync();
  }, [fontsLoaded]);

  if (!fontsLoaded) return null;
  if (!storageReady || (needsAccount && !getCloudAccount()) || freshStart) {
    const locked = storageReady && !getCloudAccount();
    const status = error?.status ?? (locked ? getCloudLockStatus() : 0);
    return (
      <View className="flex-1 bg-background-dark justify-center items-center px-8 gap-4">
        <Text className="text-white text-2xl font-bold">Workout</Text>
        <Text className="text-text-muted text-center">
          {freshStart ? "Your old workout data was cleared from this browser. New workouts sync to your Google account." :
            error?.message ?? (locked ? new CloudError(status).message : "Loading your workouts…")}
        </Text>
        {(freshStart || status !== 0) && (
          <Pressable accessibilityRole="button" className="rounded-xl bg-primary py-3 px-6" onPress={() => {
            if (freshStart) setFreshStart(false);
            else if (status === 401) location.reload();
            else if (status === 403) location.assign("/cdn-cgi/access/logout");
            else { setError(undefined); setAttempt((value) => value + 1); }
          }}>
            <Text className="font-bold text-background-dark">
              {freshStart ? "Continue" : status === 403 ? "Switch Google account" : status === 401 ? "Sign in with Google" : "Try again"}
            </Text>
          </Pressable>
        )}
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <StatusBar style="light" />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: "#102218" },
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen
            name="wizard"
            options={{
              headerShown: false,
              animation: "slide_from_right",
            }}
          />
        </Stack>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
