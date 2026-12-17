import { test } from "node:test";
import assert from "node:assert/strict";
import { occurrences } from "../packages/domain/calendar";
import type { EventInput } from "../packages/contracts/calendar";
const gym: EventInput = {
  title: "Gym",
  category: "Gym",
  location: "Studio",
  notes: "",
  importance: "Normal",
  fixed: true,
  allDay: false,
  timezone: "America/New_York",
  startDate: "2030-03-03",
  endDate: "2030-03-03",
  startTime: "09:00",
  endTime: "10:00",
  goalId: null,
  preparation: "",
  prepMinutes: 15,
  travelBefore: 20,
  travelAfter: 10,
  reminderMinutes: 30,
};
test("weekly routines preserve wall time across DST, buffers and reminder instants", () => {
  const dates = occurrences(gym, { frequency: "Weekly", until: "2030-03-17" });
  assert.deepEqual(
    dates.map((d) => d.startsAt.toISOString()),
    [
      "2030-03-03T14:00:00.000Z",
      "2030-03-10T13:00:00.000Z",
      "2030-03-17T13:00:00.000Z",
    ],
  );
  assert.equal(dates[1].reservedFrom.toISOString(), "2030-03-10T12:25:00.000Z");
  assert.equal(dates[1].remindAt?.toISOString(), "2030-03-10T12:30:00.000Z");
});
test("inclusive all-day trips preserve civil dates and monthly routines skip absent dates", () => {
  const dates = occurrences(
    { ...gym, allDay: true, startDate: "2030-03-09", endDate: "2030-03-10" },
    { frequency: "Once", until: null },
  );
  assert.equal((+dates[0].endsAt - +dates[0].startsAt) / 3600000, 47);
  const months = occurrences(
    { ...gym, startDate: "2030-01-31", endDate: "2030-01-31" },
    { frequency: "Monthly", until: "2030-03-31" },
  );
  assert.equal(months.length, 2);
  assert.throws(
    () =>
      occurrences(
        {
          ...gym,
          startDate: "2030-03-10",
          endDate: "2030-03-10",
          startTime: "02:30",
        },
        { frequency: "Once", until: null },
      ),
    /gap/,
  );
  assert.throws(
    () =>
      occurrences(
        { ...gym, endTime: "08:00" },
        { frequency: "Once", until: null },
      ),
    /end must follow/,
  );
});
