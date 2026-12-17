import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Temporal } from "@js-temporal/polyfill";
import type { CalendarFeed } from "../../../../packages/contracts/calendar";
import { request } from "../client";
import { bounds } from "../../../../packages/domain/scheduling";
import type {
  Kind,
  Planning,
  Version,
  Slot,
} from "../../../../packages/contracts/planning";
import type { Account } from "../../../../packages/contracts/foundation";
import { Section, Button, today, type Commands } from "./shared";
import { SlotList } from "./SlotList";
function VersionView({
  v,
  versions,
  c,
}: {
  v: Version;
  versions: Version[];
  c: Commands;
}) {
  const parents = v.parentIds.map((id) => versions.find((p) => p.id === id));
  const stale = parents.some(
    (p) =>
      p?.state !== "Approved" ||
      p.parentIds.some(
        (id) => versions.find((a) => a.id === id)?.state !== "Approved",
      ),
  );
  return (
    <article className="version">
      <h3>
        Version {v.revision} <span className="plan-badge">{v.state}</span>
      </h3>
      <p>{v.rationale}</p>
      <small>
        {new Date(v.createdAt).toLocaleString()} · {v.snapshot.timezone}
        {v.restoredFrom ? " · Restoration proposal" : ""}
      </small>
      {parents.length > 0 && (
        <p>
          Derived from{" "}
          {parents
            .map((p) => p?.kind + " " + p?.period + " v" + p?.revision)
            .join(", ")}
          .
        </p>
      )}
      {stale && (
        <p className="warn">
          The parent plan has changed. Generate a new proposal to reconcile this
          plan.
        </p>
      )}
      {!!v.snapshot.goalContext?.length && (
        <details>
          <summary>Goal context for this version</summary>
          {v.snapshot.goalContext.map((g) => (
            <div key={g.id}>
              <strong>{g.title}</strong>
              <p>{g.description}</p>
              <p>{g.expectedOutcome}</p>
              {g.successCriteria && (
                <p>Success criteria · {g.successCriteria}</p>
              )}
            </div>
          ))}
        </details>
      )}
      <SlotList slots={v.snapshot.slots} zone={v.snapshot.timezone} />
      {v.snapshot.issues.map((m, i) => (
        <p className="warn" key={i}>
          {m}
        </p>
      ))}
      <div className="actions">
        {v.state === "Draft" && (
          <>
            <button
              className="primary"
              disabled={c.pending || !!v.snapshot.issues.length || stale}
              onClick={() =>
                c.save("/plans/" + v.id + "/approve", {}, "Plan approved.")
              }
            >
              Approve plan
            </button>
            <button
              disabled={c.pending}
              onClick={() =>
                c.save("/plans/" + v.id + "/reject", {}, "Proposal rejected.")
              }
            >
              Reject
            </button>
          </>
        )}
        {v.state === "Superseded" && (
          <button
            className="text-btn"
            disabled={c.pending}
            onClick={() =>
              c.save(
                "/plans/" + v.id + "/restore",
                {},
                "Restoration proposed. Review the new version.",
              )
            }
          >
            Propose restoration
          </button>
        )}
      </div>
    </article>
  );
}
export function Plans({
  daily,
  data,
  c,
  account,
}: {
  daily: boolean;
  data: Planning;
  c: Commands;
  account: Account;
}) {
  const [params] = useSearchParams();
  const target = params.get("date");
  const [kind, setKind] = useState<Kind>(
      daily ? "Daily" : params.get("kind") === "Weekly" ? "Weekly" : "Monthly",
    ),
    [date, setDate] = useState(
      target &&
        /^\d{4}-\d{2}-\d{2}$/.test(target) &&
        !Number.isNaN(Date.parse(target))
        ? target
        : today(account.preferences.timezone),
    );
  const next = Temporal.PlainDate.from(date).add({ days: 1 }).toString();
  const calendar = useQuery({
    enabled: daily,
    queryKey: ["calendar", date, next],
    queryFn: () =>
      request<CalendarFeed>("/calendar?from=" + date + "&until=" + next),
  });
  const [selected, setSelected] = useState<string[]>([]),
    [reason, setReason] = useState("");
  const period = bounds(kind, date, account.preferences.weekStart);
  const versions = data.versions.filter(
    (v) => v.kind === kind && v.period === period.first,
  );
  const active = versions.find((v) => v.state === "Approved");
  const parentKind = daily ? "Weekly" : "Monthly";
  const candidates = new Set(
    data.versions
      .filter(
        (v) =>
          v.kind === parentKind &&
          v.state === "Approved" &&
          v.parentIds.every(
            (id) =>
              data.versions.find((p) => p.id === id)?.state === "Approved",
          ),
      )
      .flatMap((v) =>
        v.snapshot.slots
          .filter((s) =>
            daily
              ? s.date === date
              : s.date.slice(0, 7) >= period.first.slice(0, 7) &&
                s.date.slice(0, 7) <= period.last.slice(0, 7),
          )
          .map((s) => s.id),
      ),
  );
  const available = data.tasks.filter(
    (t) =>
      ["In progress", "Not started"].includes(t.status) &&
      (kind === "Monthly" || candidates.has(t.id)),
  );
  function reset() {
    setSelected([]);
    setReason("");
  }
  return (
    <>
      <Section title={daily ? "Morning review" : "Planning period"}>
        <div className="fields">
          {!daily && (
            <label>
              Plan horizon
              <select
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as Kind);
                  reset();
                }}
              >
                <option>Monthly</option>
                <option>Weekly</option>
              </select>
            </label>
          )}
          <label>
            Earliest scheduling date
            <input
              type="date"
              value={date}
              min="2000-01-01"
              max="2100-12-31"
              onChange={(e) => {
                if (e.target.value && e.target.value !== date) {
                  setDate(e.target.value);
                  reset();
                }
              }}
            />
          </label>
        </div>
        <p>
          {period.first}
          {period.last !== period.first ? " through " + period.last : ""} ·{" "}
          {account.preferences.timezone}
        </p>
        {daily && (
          <>
            <p>
              Available {account.preferences.availableFrom}–
              {account.preferences.availableTo}, with{" "}
              {account.preferences.breakMinutes}-minute breaks.{" "}
              {data.tasks.filter((t) => t.status === "Missed").length} missed
              tasks need review.
            </p>
            <p>
              {calendar.isError
                ? "Calendar unavailable. "
                : calendar.isLoading
                  ? "Checking commitments… "
                  : calendar.data?.events.length
                    ? calendar.data.events.map((e) => e.title).join(", ") +
                      " reserved. "
                    : "No calendar commitments. "}
              Any new commitments?{" "}
              <Link to="/calendar">Add a calendar event</Link> before generating
              the schedule.
            </p>
          </>
        )}
      </Section>
      <Section title="Create a proposal">
        <form
          className="plan-form"
          onSubmit={async (e) => {
            e.preventDefault();
            await c.save(
              "/plans",
              { kind, date, taskIds: selected, reason },
              "Proposal evaluated. Review the version below.",
            );
          }}
        >
          {active && (
            <button
              type="button"
              className="text-btn"
              onClick={() =>
                setSelected(
                  active.selection.filter((id) =>
                    available.some((t) => t.id === id),
                  ),
                )
              }
            >
              Select current eligible assignments
            </button>
          )}
          <fieldset>
            <legend>Assigned work</legend>
            {available.map((t) => (
              <label key={t.id} className="tick">
                <input
                  type="checkbox"
                  checked={selected.includes(t.id)}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked
                        ? [...selected, t.id]
                        : selected.filter((id) => id !== t.id),
                    )
                  }
                />
                <span>
                  {t.title} <small>· {t.minutes} min</small>
                </span>
              </label>
            ))}
            {!available.length && (
              <p>
                {kind === "Monthly" ? (
                  <Link to="/tasks">Add an eligible task to begin.</Link>
                ) : (
                  <Link to="/growth-planner">
                    Approve a {parentKind.toLowerCase()} plan with work assigned
                    to this period.
                  </Link>
                )}
              </p>
            )}
          </fieldset>
          <label>
            Planning notes or reason for change
            <input
              required
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="What should this plan accomplish?"
            />
          </label>
          <button
            className="primary"
            disabled={c.pending || (!selected.length && !active)}
          >
            Generate {kind.toLowerCase()} proposal
          </button>
        </form>
      </Section>
      <Section title="Plans and version history">
        {!versions.length ? (
          <p>No proposals for this period.</p>
        ) : (
          versions.map((v) => (
            <VersionView key={v.id} v={v} versions={data.versions} c={c} />
          ))
        )}
      </Section>
    </>
  );
}
