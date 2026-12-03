import { EXERCISES } from "@/lib/storage/seed-data";

// Catalog IDs are permanent once referenced by a cloud workout. Append new entries.
export const exerciseCatalog = EXERCISES.map((exercise, index) => ({ ...exercise, id: index + 1 }));
