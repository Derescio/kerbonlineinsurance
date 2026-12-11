// The registration box (5.2, screen 08). The lookup only matches demo plates (call 6), so this
// just makes two spellings of one plate compare equal: case, spaces and dashes don't count.

export const plateError = "Enter your registration.";

/** "vw21-gql " → "VW21GQL" */
export function normalisePlate(input: string): string {
  return input.replace(/[\s-]+/g, "").toUpperCase();
}

/**
 * A plate typed on the gate's second-car step (6.1c, decision 4), normalised, or null when it
 * isn't 2 to 8 letters and digits: a junk plate is neither stored nor taken as a different car
 */
export function typedPlate(input: string | undefined): string | null {
  if (input === undefined) return null;
  const plate = normalisePlate(input);
  return /^[A-Z0-9]{2,8}$/.test(plate) ? plate : null;
}
