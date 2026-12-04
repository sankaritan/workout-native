import { fireEvent, render, screen } from "@testing-library/react-native";
import { router, useLocalSearchParams } from "expo-router";
import WorkoutDetailScreen from "@/app/workout/[id]";
import {
  initStorage,
  insertCompletedSession,
  insertSessionTemplate,
  insertWorkoutPlan,
  resetStorage,
} from "@/lib/storage/storage";

jest.mock("expo-router", () => ({
  router: { push: jest.fn() },
  useFocusEffect: jest.fn(),
  useLocalSearchParams: jest.fn(),
}));

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));

jest.mock("@expo/vector-icons", () => ({ MaterialIcons: "MaterialIcons" }));

const startedAt = "2025-01-01T00:00:00.000Z";

beforeEach(async () => {
  jest.clearAllMocks();
  await initStorage();
});

afterEach(async () => {
  await resetStorage();
});

function createPlan() {
  const planId = insertWorkoutPlan({
    name: "Sample plan",
    description: null,
    weekly_frequency: 2,
    duration_weeks: 4,
    estimated_duration_minutes: 30,
    created_at: startedAt,
    is_active: true,
  });
  jest.mocked(useLocalSearchParams).mockReturnValue({ id: String(planId) });
  return planId;
}

it("continues the open planned session from the plan", () => {
  const planId = createPlan();
  const template = {
    workout_plan_id: planId,
    target_muscle_groups: '["Chest"]',
    estimated_duration_minutes: 30,
  };
  insertSessionTemplate({ ...template, sequence_order: 1, name: "Day 1" });
  const openTemplateId = insertSessionTemplate({ ...template, sequence_order: 2, name: "Day 2" });
  insertCompletedSession({
    workout_plan_id: planId,
    session_template_id: openTemplateId,
    started_at: startedAt,
    completed_at: null,
    notes: null,
  });

  render(<WorkoutDetailScreen />);
  fireEvent.press(screen.getByText("Continue Session"));

  expect(router.push).toHaveBeenCalledWith(`/session/${openTemplateId}`);
});

it("continues the open quick workout from the plan", () => {
  const planId = createPlan();
  insertSessionTemplate({
    workout_plan_id: planId,
    name: "Day 1",
    sequence_order: 1,
    target_muscle_groups: '["Chest"]',
    estimated_duration_minutes: 30,
  });
  const sessionId = insertCompletedSession({
    workout_plan_id: planId,
    session_template_id: -1,
    session_type: "single",
    name: "Push-up",
    started_at: startedAt,
    completed_at: null,
    notes: null,
  });

  render(<WorkoutDetailScreen />);
  fireEvent.press(screen.getByText("Continue Session"));

  expect(router.push).toHaveBeenCalledWith(`/single-session/${sessionId}`);
});
