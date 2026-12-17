import { useState, type FormEvent } from "react";
import { Temporal } from "@js-temporal/polyfill";
import {
  categories,
  repeats,
  isTrip,
  type EventInput,
  type EventRow,
  type Repeat,
} from "../../../../packages/contracts/calendar";
import type { Goal } from "../../../../packages/contracts/planning";
import { request } from "../client";
export function civil(value: string, zone: string) {
  return Temporal.Instant.from(value).toZonedDateTimeISO(zone);
}
export function EventForm({
  event,
  date,
  time,
  zone,
  goals,
  done,
  cancel,
}: {
  event?: EventRow;
  date: string;
  time?: string;
  zone: string;
  goals: Goal[];
  done: (id: string, count: number) => Promise<void>;
  cancel: () => void;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [allDay, setAllDay] = useState(event?.allDay ?? false),
    [category, setCategory] = useState<EventInput["category"]>(
      event?.category ?? "Personal",
    );
  const [frequency, setFrequency] = useState<Repeat["frequency"]>("Once");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const timezone = event?.timezone ?? zone;
  const start = event ? civil(event.startsAt, timezone) : null,
    end = event ? civil(event.endsAt, timezone) : null;
  const first = start?.toPlainDate().toString() ?? date;
  const defaultEnd = Temporal.PlainDateTime.from(
    date + "T" + (time ?? "09:00"),
  ).add({ hours: 1 });
  const [startDate, setStartDate] = useState(first),
    [endDate, setEndDate] = useState(
      end
        ? (event?.allDay ? end.subtract({ days: 1 }) : end)
            .toPlainDate()
            .toString()
        : defaultEnd.toPlainDate().toString(),
    );
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setBusy(true);
    const d = new FormData(e.currentTarget),
      s = (k: string) => String(d.get(k) ?? "").trim();
    const data: EventInput = {
      title: s("title"),
      category,
      allDay,
      timezone: s("timezone"),
      startDate,
      endDate,
      startTime: s("startTime") || "00:00",
      endTime: s("endTime") || "00:00",
      importance: s("importance") as EventInput["importance"],
      location: s("location"),
      fixed: s("fixed") === "Fixed",
      goalId: s("goalId") || null,
      notes: s("notes"),
      preparation: s("preparation"),
      travelBefore: Number(s("travelBefore")),
      travelAfter: Number(s("travelAfter")),
      prepMinutes: Number(s("prepMinutes")),
      reminderMinutes: s("reminder") === "" ? null : Number(s("reminder")),
    };
    try {
      if (event) {
        await request("/events/" + event.id, "PUT", {
          event: data,
          revision: event.revision,
        });
        await done(event.id, 1);
      } else {
        const added = await request<{ id: string; count: number }>(
          "/events",
          "POST",
          {
            event: data,
            repeat: { frequency, until: s("until") || null },
            requestId,
          },
        );
        await done(added.id, added.count);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save event.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="cal-form" onSubmit={submit}>
      <label>
        Event title
        <input
          autoFocus
          name="title"
          required
          maxLength={150}
          defaultValue={event?.title}
          placeholder="What’s on your calendar?"
        />
      </label>
      <div className="cal-fields">
        <label>
          Category
          <select
            aria-label="Category"
            value={category}
            onChange={(e) => {
              const v = e.target.value as EventInput["category"];
              setCategory(v);
              if (isTrip(v)) setAllDay(true);
            }}
          >
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          Commitment
          <select
            name="fixed"
            defaultValue={event?.fixed === false ? "Flexible" : "Fixed"}
          >
            <option>Fixed</option>
            <option>Flexible</option>
          </select>
        </label>
      </div>
      <label className="cal-check">
        <input
          type="checkbox"
          checked={allDay}
          onChange={(e) => setAllDay(e.target.checked)}
        />
        All day
      </label>
      <div className="cal-fields">
        <label>
          Start date
          <input
            required
            type="date"
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value);
              if (endDate < e.target.value || endDate === startDate)
                setEndDate(e.target.value);
            }}
          />
        </label>
        <label>
          {allDay ? "Last day (included)" : "End date"}
          <input
            required
            type="date"
            min={startDate}
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </label>
        {!allDay && (
          <>
            <label>
              Start time
              <input
                required
                type="time"
                name="startTime"
                defaultValue={
                  start?.toPlainTime().toString({ smallestUnit: "minute" }) ??
                  time ??
                  "09:00"
                }
              />
            </label>
            <label>
              End time
              <input
                required
                type="time"
                name="endTime"
                defaultValue={
                  end?.toPlainTime().toString({ smallestUnit: "minute" }) ??
                  defaultEnd.toPlainTime().toString({ smallestUnit: "minute" })
                }
              />
            </label>
          </>
        )}
      </div>
      <div className="cal-fields">
        <label>
          Timezone
          <input
            name="timezone"
            required
            defaultValue={timezone}
            maxLength={100}
            list="calendar-zones"
          />
          <datalist id="calendar-zones">
            {Intl.supportedValuesOf("timeZone").map((z) => (
              <option key={z}>{z}</option>
            ))}
          </datalist>
        </label>
        {!event ? (
          <label>
            Repeat
            <select
              value={frequency}
              onChange={(e) =>
                setFrequency(e.target.value as Repeat["frequency"])
              }
            >
              {repeats.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
        ) : (
          event.seriesId && (
            <p>
              Changes apply to this occurrence of the{" "}
              {event.recurrence.toLowerCase()} routine.
            </p>
          )
        )}
        {!event && frequency !== "Once" && (
          <label>
            Repeat until
            <input required type="date" min={startDate} name="until" />
          </label>
        )}
      </div>
      <div className="cal-fields">
        <label>
          Location
          <input
            name="location"
            defaultValue={event?.location}
            maxLength={300}
          />
        </label>
        <label>
          Importance
          <select
            name="importance"
            defaultValue={event?.importance ?? "Normal"}
          >
            {["High", "Normal", "Low"].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Associated goal
        <select name="goalId" defaultValue={event?.goalId ?? ""}>
          <option value="">No linked goal</option>
          {goals
            .filter((g) => g.state === "Active" || g.id === event?.goalId)
            .map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
        </select>
      </label>
      <label>
        Preparation requirements
        <textarea
          name="preparation"
          rows={2}
          defaultValue={event?.preparation}
          maxLength={1500}
          placeholder={
            isTrip(category)
              ? "What needs to be ready before departure?"
              : "Materials, topics or logistics to prepare"
          }
        />
      </label>
      <div className="cal-fields">
        <label>
          Prep buffer (min)
          <input
            type="number"
            name="prepMinutes"
            min="0"
            max="1440"
            defaultValue={event?.prepMinutes ?? 0}
          />
        </label>
        <label>
          Travel before (min)
          <input
            type="number"
            name="travelBefore"
            min="0"
            max="1440"
            defaultValue={event?.travelBefore ?? 0}
          />
        </label>
        <label>
          Travel after (min)
          <input
            type="number"
            name="travelAfter"
            min="0"
            max="1440"
            defaultValue={event?.travelAfter ?? 0}
          />
        </label>
      </div>
      <label>
        In-app reminder (minutes before)
        <input
          type="number"
          name="reminder"
          min="0"
          max="10080"
          defaultValue={event?.reminderMinutes ?? ""}
          placeholder="Leave blank for none"
        />
      </label>
      <label>
        Notes
        <textarea
          rows={2}
          name="notes"
          defaultValue={event?.notes}
          maxLength={2000}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="cal-actions">
        <button type="button" onClick={cancel}>
          Back
        </button>
        <button disabled={busy} className="primary">
          {busy ? "Saving…" : event ? "Save occurrence" : "Save event"}
        </button>
      </div>
    </form>
  );
}
