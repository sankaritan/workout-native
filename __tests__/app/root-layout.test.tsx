import React from "react";
import { renderAsync } from "@testing-library/react-native";
import { useFonts } from "expo-font";
import RootLayout from "@/app/_layout";

jest.mock("expo-font", () => ({ useFonts: jest.fn(() => [false, null]) }));
jest.mock("@expo/vector-icons", () => ({
  MaterialIcons: { getFontFamily: () => "material" },
}));
jest.mock("expo-router", () => ({ Stack: () => null }));
jest.mock("react-native-gesture-handler", () => ({ GestureHandlerRootView: () => null }));
jest.mock("@/lib/cloud/catalog", () => ({ exerciseCatalog: [] }));
jest.mock("@/lib/cloud/client", () => ({
  cloudEnabled: false,
  useCloudRevision: jest.fn(),
}));
jest.mock("@/lib/storage/seed-data", () => ({ seedExercises: jest.fn() }));
jest.mock("@/lib/storage/storage", () => ({ initStorage: jest.fn(async () => {}) }));
jest.mock("@/global.css", () => ({}));
jest.mock("../../assets/fonts/MaterialIcons.ttf", () => 42);

it("preloads the local Material Icons asset under the font family used by Expo icons", async () => {
  await renderAsync(<RootLayout />);
  expect(useFonts).toHaveBeenCalledWith(expect.objectContaining({
    material: require("../../assets/fonts/MaterialIcons.ttf"),
  }));
});
