type Unit = "kg" | "lbs";

export function weightInUnit(weight: number, from: Unit | undefined, to: Unit) {
  if ((from ?? "kg") === to) return weight;
  return Number((weight * (to === "kg" ? 0.45359237 : 1 / 0.45359237)).toFixed(2));
}
