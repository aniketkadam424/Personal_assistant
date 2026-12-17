import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { request } from "../client";
import {
  isTrip,
  type EventDetail,
  type Conflict,
} from "../../../../packages/contracts/calendar";
import type { Planning } from "../../../../packages/contracts/planning";
import { civil } from "./EventForm";

export function when(
  e: { startsAt: string; endsAt: string; allDay: boolean; timezone: string },
  zone: string,
) {
  if (e.allDay) {
    const first = civil(e.startsAt, e.timezone).toPlainDate().toString(),
      last = civil(e.endsAt, e.timezone)
        .subtract({ days: 1 })
        .toPlainDate()
        .toString();
    return (first === last ? first : first + " – " + last) + " · All day";
  }
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: zone,
  }).formatRange(new Date(e.startsAt), new Date(e.endsAt));
}
export function Conflicts({
  items,
  replan,
}: {
  items: Conflict[];
  replan?: (c: Conflict) => void;
}) {
  if (!items.length) return null;
  return (
    <section className="cal-conflicts">
      <h3>Needs review</h3>
      {items.map((c, i) => (
        <div key={i}>
          <p>{c.message}</p>
          {c.plan && replan && (
            <button className="text-btn" onClick={() => replan(c)}>
              Recalculate {c.plan.kind.toLowerCase()} plan
            </button>
          )}
        </div>
      ))}
    </section>
  );
}
export async function refreshCalendar(
  cache: ReturnType<typeof useQueryClient>,
) {
  await Promise.all(
    [
      "calendar",
      "event",
      "reminders",
      "planning",
      "dashboard",
      "goal-history",
    ].map((k) => cache.invalidateQueries({ queryKey: [k] })),
  );
}
export function EventDetails({
  id,
  zone,
  planning,
  edit,
  close,
}: {
  id: string;
  zone: string;
  planning: Planning | undefined;
  edit: (v: EventDetail) => void;
  close: () => void;
}) {
  const q = useQuery({
    queryKey: ["event", id],
    queryFn: () => request<EventDetail>("/events/" + id),
  });
  const cache = useQueryClient();
  const [packingChange,setPackingChange]=useState<{id:string;packed:boolean}|null>(null);
  const [planLink, setPlanLink] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [confirm, setConfirm] = useState(false);
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
      await refreshCalendar(cache);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }
  if (q.isPending) return <p role="status">Loading event…</p>;
  if (q.isError)
    return (
      <p role="alert">
        {q.error.message} <button onClick={() => q.refetch()}>Retry</button>
      </p>
    );
  const e = q.data,
    trip = isTrip(e.category);
  return (
    <div className="cal-detail">
      <div className="cal-detail-top">
        <span>{e.category}</span>
        <span>
          {e.fixed ? "Fixed" : "Flexible"} · {e.importance} importance
        </span>
      </div>
      <h3 className="event-name">{e.title}</h3>
      <p>
        {when(e, zone)} · {e.allDay ? e.timezone : zone}
      </p>
      {e.location && <p>{e.location}</p>}
      {e.seriesId && (
        <p>
          {e.recurrence} routine through {e.repeatUntil} · {e.timezone}
        </p>
      )}
      {e.notes && <p className="cal-notes">{e.notes}</p>}
      <p>
        {e.prepMinutes} min preparation · {e.travelBefore} min travel before ·{" "}
        {e.travelAfter} min after
      </p>
      {e.reminderMinutes !== null && (
        <p>Reminder · {e.reminderMinutes} minutes before</p>
      )}
      {e.goalId && (
        <p>
          Goal ·{" "}
          {planning?.goals.find((g) => g.id === e.goalId)?.title ??
            "Linked goal"}
        </p>
      )}
      <div className="cal-actions">
        <button className="text-btn" disabled={busy} onClick={() => edit(e)}>
          Edit occurrence
        </button>
        <button onClick={() => setConfirm(!confirm)}>Cancel event…</button>
      </div>
      {confirm && (
        <form
          className="cal-form cal-warning"
          onSubmit={(ev) => {
            ev.preventDefault();
            const future = new FormData(ev.currentTarget).has("future");
            void run(async () => {
              await request("/events/" + id + "/cancel", "POST", {
                revision: e.revision,
                future,
              });
              close();
            });
          }}
        >
          <p>
            Release this reservation? Existing preparation tasks stay in Tasks.
          </p>
          {e.seriesId && (
            <label className="cal-check">
              <input name="future" type="checkbox" />
              Also cancel later occurrences in this series
            </label>
          )}
          <button className="primary" disabled={busy}>
            Confirm cancellation
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && (
        <p role="status" className="plan-feedback">
          {notice}
        </p>
      )}
      <Conflicts
        items={e.conflicts}
        replan={(c) => {
          if (c.plan) {
            const p = c.plan;
            void run(async () => {
              const v = await request<{ state: string }>("/plans", "POST", {
                kind: p.kind,
                date: p.startOn,
                taskIds: p.selection,
                reason: "Accommodate " + e.title,
              });
              setPlanLink(
                (p.kind === "Daily" ? "/daily-planner" : "/growth-planner") +
                  "?kind=" +
                  p.kind +
                  "&date=" +
                  p.startOn,
              );
              setNotice(
                v.state === "Approved"
                  ? "Routine same-day adjustment approved."
                  : "Proposal created. Review the version in " +
                      (p.kind === "Daily"
                        ? "Daily Planner."
                        : "Growth Planner."),
              );
            });
          }
        }}
      />
      {planLink && (
        <Link className="text-btn" to={planLink}>
          Open recalculated plan
        </Link>
      )}
      {e.conflicts.some((c) => c.plan) && (
        <div className="cal-actions">
          <Link to="/growth-planner">Growth Planner</Link>
          <Link to="/daily-planner">Daily Planner</Link>
        </div>
      )}
      {trip && (
        <section>
          <h3>Packing checklist</h3>
          {e.packing.map((p) => (
            <label className="cal-check" key={p.id}>
              <input
                type="checkbox"
                checked={packingChange?.id===p.id?packingChange.packed:p.packed}
                disabled={busy}
                onChange={(ev) => {
                  const packed = ev.target.checked;
                  setPackingChange({id:p.id,packed});
                  void run(async () => {
                    await request(
                      "/events/" + id + "/packing/" + p.id,
                      "PATCH",
                      { packed },
                    );
                  }).finally(()=>setPackingChange(null));
                }}
              />
              {p.label}
            </label>
          ))}
          <form
            className="cal-actions"
            onSubmit={(ev) => {
              ev.preventDefault();
              const form = ev.currentTarget,
                label = String(new FormData(form).get("label"));
              void run(async () => {
                await request("/events/" + id + "/packing", "POST", { label });
                form.reset();
              });
            }}
          >
            <input
              aria-label="Packing item"
              name="label"
              required
              maxLength={120}
              placeholder="Add a packing item"
            />
            <button disabled={busy}>Add item</button>
          </form>
          <h3>Deadlines before your return</h3>
          {e.beforeDeparture.length ? (
            e.beforeDeparture.map((t) => (
              <p key={t.id}>
                {t.title} · due {t.deadline}
              </p>
            ))
          ) : (
            <p>No open task deadlines before your return.</p>
          )}
        </section>
      )}
      <section>
        <h3>Event preparation</h3>
        {e.preparation && <p>{e.preparation}</p>}
        {e.tasks.map((t) => (
          <p key={t.id}>
            <Link to="/tasks">{t.title}</Link> · {t.minutes} min · {t.status}
          </p>
        ))}
        <p>
          <b>{e.ideaSource}</b> · {e.ideas.rationale}
        </p>
        <form
          className="cal-form"
          key={e.revision + e.ideaSource + JSON.stringify(e.ideas.tasks)}
          onSubmit={(ev) => {
            ev.preventDefault();
            const d = new FormData(ev.currentTarget);
            const tasks = d
              .getAll("pick")
              .map((i) => ({
                title: String(d.get("title" + i)),
                minutes: Number(d.get("minutes" + i)),
              }));
            if (!tasks.length) {
              setError("Select at least one preparation task.");
              return;
            }
            void run(async () => {
              const r = await request<{ created: number }>(
                "/events/" + id + "/prepare",
                "POST",
                {
                  revision: e.revision,
                  goalId: String(d.get("goalId") || "") || null,
                  tasks,
                  packing: d.getAll("pack").map(String),
                },
              );
              setNotice(r.created + " preparation tasks added.");
            });
          }}
        >
          {e.ideas.tasks.map((t, i) => {
            const added = e.tasks.some(
              (a) => a.title.toLowerCase() === t.title.toLowerCase(),
            );
            return (
              <div className="prep-row" key={i}>
                <input
                  type="checkbox"
                  aria-label={"Select " + t.title}
                  name="pick"
                  value={i}
                  defaultChecked={!added}
                  disabled={added}
                />
                <input
                  aria-label={"Preparation task " + (i + 1)}
                  name={"title" + i}
                  defaultValue={t.title}
                  maxLength={150}
                  required
                />
                <input
                  type="number"
                  aria-label={"Minutes for task " + (i + 1)}
                  min="1"
                  max="480"
                  name={"minutes" + i}
                  defaultValue={t.minutes}
                  required
                />
              </div>
            );
          })}
          {e.ideas.packing
            .filter((label) => !e.packing.some((p) => p.label === label))
            .map((label) => (
              <label className="cal-check" key={label}>
                <input
                  type="checkbox"
                  defaultChecked
                  name="pack"
                  value={label}
                />
                Pack {label}
              </label>
            ))}
          <label>
            Preparation goal
            <select name="goalId" defaultValue={e.goalId ?? ""}>
              {!e.goalId && (
                <option value="">
                  Create a preparation goal for this event
                </option>
              )}
              {planning?.goals
                .filter((g) => g.state === "Active")
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.title}
                  </option>
                ))}
            </select>
          </label>
          <div className="cal-actions">
            <button className="primary" disabled={busy}>
              Approve selected tasks
            </button>
          </div>
        </form>
        {planning?.aiConfigured && planning.profile?.aiEnabled ? (
          <button
            className="text-btn"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await request("/events/" + id + "/ai-preparation", "POST", {
                  revision: e.revision,
                });
                setNotice("AI suggestions are ready for review.");
              })
            }
          >
            Generate AI preparation
          </button>
        ) : (
          <p>
            <Link to="/settings?section=ai">AI Configuration</Link> · Event preparation uses the selected local model.
          </p>
        )}
      </section>
    </div>
  );
}
