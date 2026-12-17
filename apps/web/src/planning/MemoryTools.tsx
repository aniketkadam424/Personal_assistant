import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Temporal } from "@js-temporal/polyfill";
import type { ChatTurn } from "../../../../packages/contracts/planning";
import { request } from "../client";
import { Section } from "./shared";

export function TurnTools({
  turn,
  waiting,
}: {
  turn: ChatTurn;
  waiting: boolean;
}) {
  const cache = useQueryClient(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const draft = turn.proposal;
  async function decide(approve: boolean) {
    setBusy(true);
    setError("");
    try {
      await request("/assistant/chat/" + turn.id + "/decision", "POST", {
        approve,
      });
      await Promise.all(
        [
          "assistant-chat",
          "planning",
          "dashboard",
          "calendar",
          "event",
          "reminders",
          "goal-history",
        ].map((k) => cache.invalidateQueries({ queryKey: [k] })),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function forget() {
    if (
      !window.confirm(
        "Delete this message, its reply and any personal records linked to this turn?",
      )
    )
      return;
    setError("");
    setBusy(true);
    try {
      await request("/assistant/chat/" + turn.id, "DELETE", {});
      await Promise.all(
        ["personal-records", "assistant-chat"].map((k) =>
          cache.invalidateQueries({ queryKey: [k] }),
        ),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="turn-tools">
      {draft?.action && (
        <aside className="action-preview">
          <strong>{draft.action.kind}</strong>
          <p>
            {draft.action.kind === "Calendar event"
              ? [
                  draft.action.title,
                  draft.action.category,
                  draft.action.date,
                  draft.action.start + "–" + draft.action.end,
                  draft.timezone,
                ].join(" · ")
              : [
                  draft.action.date,
                  draft.action.reason,
                  ...(draft.taskTitles ?? []),
                ].join(" · ")}
          </p>
          {draft.state === "Pending" ? (
            <div className="actions">
              <button
                className="primary"
                disabled={busy}
                onClick={() => decide(true)}
              >
                {draft.action.kind === "Calendar event"
                  ? "Approve and add event"
                  : "Submit to planner"}
              </button>
              <button disabled={busy} onClick={() => decide(false)}>
                Dismiss proposal
              </button>
            </div>
          ) : (
            <p>
              {draft.state === "Applied" ? (
                <Link
                  to={
                    draft.action.kind === "Calendar event"
                      ? "/calendar"
                      : draft.action.kind === "Weekly plan"
                        ? "/growth-planner"
                        : "/daily-planner"
                  }
                >
                  {draft.action.kind === "Calendar event"
                    ? "Event added · Open calendar"
                    : "Submitted · Review plan"}
                </Link>
              ) : (
                "Proposal dismissed"
              )}
            </p>
          )}
        </aside>
      )}
      {turn.state !== "Requested" && (
        <details>
          <summary>Message options</summary>
          <div className="actions">
            {turn.state === "Answered" && (
              <>
                <Link
                  to="/assistant?section=memory"
                  state={{
                    memory: {
                      kind: "Conversation summary",
                      title: turn.question.slice(0, 150),
                      details: (draft?.summary || turn.advice).slice(0, 1800),
                      turnId: turn.id,
                    },
                  }}
                >
                  Review and save memory
                </Link>
                <Link
                  to="/assistant?section=memory"
                  state={{
                    memory: {
                      kind: "Recommendation outcome",
                      title: turn.question.slice(0, 150),
                      details: "",
                      turnId: turn.id,
                    },
                  }}
                >
                  Record an outcome
                </Link>
              </>
            )}
            <button disabled={waiting || busy} onClick={forget}>
              Delete message
            </button>
          </div>
        </details>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
export function PersonalData() {
  const [confirmation, setConfirmation] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const cache = useQueryClient();
  return (
    <>
      <Section title="Export your workspace">
        <p>
          Download your preferences, goals, calendar, tasks, plans, conversation
          history, personal records, discipline decisions and approval history
          as JSON.
        </p>
        <a className="text-btn" href="/api/v1/personal-data/export" download>
          Download personal data
        </a>
      </Section>
      <Section title="Delete personal records">
        <p>
          This erases your goals, events, tasks, plans, growth profile, memory,
          conversations and personal activity history, including discipline
          settings and access windows. Your sign-in and general workspace
          preferences are retained.
        </p>
        <form
          className="plan-form"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setNotice("");
            try {
              await request("/personal-data", "DELETE", { confirmation });
              await Promise.all(
                [
                  "eligibility",
                  "discipline-history",
                  "planning",
                  "dashboard",
                  "calendar",
                  "reminders",
                  "event",
                  "goal-history",
                  "assistant-chat",
                  "personal-records",
                  "performance-period",
                  "memory-events",
                ].map((k) => cache.invalidateQueries({ queryKey: [k] })),
              );
              setConfirmation("");
              setNotice("Personal records erased.");
            } catch (err) {
              setNotice((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Type “Erase my personal records” to confirm
            <input
              value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)}
            />
          </label>
          <button
            className="primary"
            disabled={busy || confirmation !== "Erase my personal records"}
          >
            Erase personal records
          </button>
        </form>
        {notice && <p role="status">{notice}</p>}
      </Section>
    </>
  );
}
type PeriodEvidence = {
  from: string;
  through: string;
  plannedTasks: number;
  plannedMinutes: number;
  plannedTasksCurrentlyComplete: number;
  completionEvents: number;
  missedTaskEvents: number;
  calendarCommitments: number;
  recordedActivity: {
    kind: string;
    count: number;
    loggedMinutes: number | null;
    reportedMeanScore: number | null;
  }[];
};
export function PerformancePeriod({ date }: { date: string }) {
  const [through, setThrough] = useState(date),
    [days, setDays] = useState(7);
  const from = Temporal.PlainDate.from(through || date)
    .subtract({ days: days - 1 })
    .toString();
  const data = useQuery({
    queryKey: ["performance-period", from, through],
    queryFn: () =>
      request<PeriodEvidence>(
        "/performance-period?from=" + from + "&through=" + through,
      ),
    enabled: !!through,
  });
  return (
    <Section title="Performance history">
      <div className="fields">
        <label>
          Period
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            <option value={7}>7 days</option>
            <option value={30}>30 days</option>
          </select>
        </label>
        <label>
          Through
          <input
            type="date"
            required
            value={through}
            onChange={(e) => setThrough(e.target.value)}
          />
        </label>
      </div>
      {data.isError ? (
        <p role="alert">
          {data.error.message}{" "}
          <button onClick={() => data.refetch()}>Retry</button>
        </p>
      ) : data.data ? (
        <>
          <p>
            {from} through {through}
          </p>
          <p>
            {data.data.plannedTasksCurrentlyComplete} of{" "}
            {data.data.plannedTasks} tasks from approved daily plans are
            currently complete · {data.data.plannedMinutes} minutes planned
          </p>
          <p>
            {data.data.completionEvents} task completions ·{" "}
            {data.data.missedTaskEvents} missed-task events ·{" "}
            {data.data.calendarCommitments} calendar commitments
          </p>
          {data.data.recordedActivity.length ? (
            <ul>
              {data.data.recordedActivity.map((r) => (
                <li key={r.kind}>
                  {r.kind} · {r.count} records
                  {r.loggedMinutes !== null &&
                    " · " + r.loggedMinutes + " logged minutes"}
                  {r.reportedMeanScore !== null &&
                    " · " +
                      Math.round(r.reportedMeanScore) +
                      "% average reported score"}
                </li>
              ))}
            </ul>
          ) : (
            <p>No activity or assessment records for this period.</p>
          )}
        </>
      ) : (
        <p role="status">Choose a period to view recorded performance.</p>
      )}
      <Link
        className="text-btn"
        to="/assistant"
        state={{
          question:
            "Review my performance from " + from + " to " + through + ".",
        }}
      >
        Discuss this period with Dayframe
      </Link>
    </Section>
  );
}
