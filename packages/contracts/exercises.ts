export const exercises = {
  positives: {
    title: "Sum positive numbers",
    instruction: "Return the sum of the positive numbers in the array values.",
    example: "[-2, 3, 0, 5] → 8",
  },
  streak: {
    title: "Longest increasing run",
    instruction:
      "Return the length of the longest contiguous, strictly increasing run in the array values. An empty array has length zero.",
    example: "[1, 3, 2, 5, 8] → 3",
  },
} as const;
export type ExerciseId = keyof typeof exercises;
