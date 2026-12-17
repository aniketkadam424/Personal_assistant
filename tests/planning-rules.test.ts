import { test } from "node:test";
import assert from "node:assert/strict";
import { schedule, bounds } from "../packages/domain/scheduling";
const p = {
  timezone: "UTC",
  weekStart: 1,
  availableFrom: "09:00",
  availableTo: "12:00",
  sleepFrom: "23:00",
  sleepTo: "07:00",
  breakMinutes: 15,
};
const first = {
  id: "a",
  goalId: "g",
  title: "Foundation",
  priority: "Low",
  minutes: 30,
  deadline: null,
  fixedDate: null,
  fixedTime: null,
  status: "Not started",
  dependencies: [],
};
test("scheduler reserves fixed blocks, breaks and dependencies before allocating flexible tasks", () => {
  const fixed = {
    ...first,
    id: "fixed",
    fixedDate: "2030-01-02",
    fixedTime: "09:00",
  };
  const second = { ...first, id: "b", priority: "High", dependencies: ["a"] };
  const plan = schedule(
    "Daily",
    "2030-01-02",
    ["a", "b"],
    [first, second, fixed],
    p,
    null,
    0,
  );
  assert.deepEqual(plan.issues, []);
  assert.deepEqual(
    plan.slots.map((s) => s.id),
    ["a", "b"],
  );
  assert.equal(plan.slots[0].start, "2030-01-02T09:45:00.000Z");
  assert.equal(plan.slots[1].start, "2030-01-02T10:30:00.000Z");
  assert.equal(
    schedule("Daily", "2030-01-02", ["b"], [first, second], p, null, 0).slots
      .length,
    0,
  );
});
test("sleep, misses and infeasible deadlines are reported, overnight availability remains usable", () => {
  const prefs = {
    ...p,
    availableFrom: "20:00",
    availableTo: "04:00",
    sleepFrom: "05:00",
    sleepTo: "12:00",
  };
  assert.equal(
    schedule("Daily", "2030-01-02", ["a"], [first], prefs, null, 0).slots[0]
      .start,
    "2030-01-02T00:00:00.000Z",
  );
  for (const t of [
    { ...first, status: "Missed" },
    { ...first, minutes: 181 },
    { ...first, deadline: "2030-01-01" },
    { ...first, fixedDate: "2030-01-02", fixedTime: "05:00" },
  ])
    assert.equal(
      schedule("Daily", "2030-01-02", ["a"], [t], p, null, 0).issues.length,
      1,
    );
  assert.equal(bounds("Weekly", "2030-01-01", 0).first, "2029-12-30");
});
test("spring DST gap is never silently accepted as a fixed time", () => {
  const t = { ...first, fixedDate: "2030-03-10", fixedTime: "02:30" };
  assert.equal(
    schedule(
      "Daily",
      t.fixedDate,
      ["a"],
      [t],
      { ...p, timezone: "America/New_York" },
      null,
      0,
    ).slots.length,
    0,
  );
});

test('a fixed reservation outside the selection prevents a conflicting fixed assignment',()=>{
  const selected={...first,fixedDate:'2030-01-02',fixedTime:'10:00'};
  const other={...selected,id:'z',fixedTime:'10:15'};
  assert.equal(schedule('Daily',selected.fixedDate,['a'],[selected,other],p,null,0).slots.length,0);
});
