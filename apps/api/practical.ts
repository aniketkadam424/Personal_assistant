import { getQuickJS, shouldInterruptAfterDeadline } from "quickjs-emscripten";
import type { ExerciseId } from "../../packages/contracts/exercises.js";
// The host owns the inputs and comparisons. Each case gets a fresh WASM runtime with no host callbacks.
const positiveCases = [
  { values: [], expected: 0 },
  { values: [-4, -2], expected: 0 },
  { values: [1, 2, 3], expected: 6 },
  { values: [-4, 3, 0, 8, -9], expected: 11 },
  { values: [7, 7, -1], expected: 14 },
];
const streakCases = [
  { values: [], expected: 0 },
  { values: [9], expected: 1 },
  { values: [2, 2, 2], expected: 1 },
  { values: [1, 4, 2, 3, 7, 5], expected: 3 },
  { values: [-2, -1, 0, 6], expected: 4 },
];
export async function gradePractical(
  source: string,
  exercise: ExerciseId = "positives",
) {
  const cases = exercise === "streak" ? streakCases : positiveCases;
  const results: {
    values: number[];
    expected: number;
    actual: string;
    passed: boolean;
  }[] = [];
  const engine = await getQuickJS();
  let passed = 0;
  for (const { values, expected } of cases) {
    const item = {
      values,
      expected,
      actual: "Compilation failed",
      passed: false,
    };
    results.push(item);
    const runtime = engine.newRuntime();
    runtime.setMemoryLimit(4 * 1024 * 1024);
    runtime.setMaxStackSize(128 * 1024);
    runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 40));
    const vm = runtime.newContext();
    try {
      const compiled = vm.evalCode("(function(values){\n" + source + "\n})");
      if (compiled.error) {
        compiled.error.dispose();
        continue;
      }
      const input = vm.unwrapResult(vm.evalCode(JSON.stringify(values)));
      try {
        const result = vm.callFunction(compiled.value, vm.undefined, input);
        if (result.error) {
          item.actual = "Runtime error or time limit";
          result.error.dispose();
        } else {
          const type = vm.typeof(result.value);
          item.actual =
            type === "number"
              ? String(vm.getNumber(result.value))
              : "Returned " + type;
          item.passed =
            type === "number" && vm.getNumber(result.value) === expected;
          if (item.passed) passed++;
          result.value.dispose();
        }
      } finally {
        input.dispose();
        compiled.value.dispose();
      }
    } finally {
      vm.dispose();
      runtime.dispose();
    }
  }
  return {
    passed,
    results,
    total: cases.length,
    score: Math.round((100 * passed) / cases.length),
  };
}
