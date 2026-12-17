import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  type GoalHistory as History,
  type Planning,
} from "../../../../packages/contracts/planning";
import { request } from "../client";
import type { Commands } from "./shared";
export function GoalHistory({ data, c }: { data: Planning; c: Commands }) {
  const [filter, setFilter] = useState("All");
  const q = useQuery({
    queryKey: ["goal-history"],
    queryFn: () => request<History>("/goal-history"),
  });
  if (q.isPending) return <p>Loading goal history…</p>;
  if (q.isError)
    return (
      <p role="alert">
        {q.error.message} <button onClick={() => q.refetch()}>Retry</button>
      </p>
    );
  const history = q.data;
  const goals = data.goals
    .filter(
      (g) =>
        filter === "All" ||
        g.state === filter ||
        (filter === "Modified" &&
          history.events.some(
            (e) => e.goalId === g.id && e.action === "Edited",
          )),
    )
    .slice()
    .reverse();
  const dt = (v: string) => new Date(v).toLocaleString();
  return (
    <section className="panel plan-section">
      <label>
        Show goals
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          {[
            "All",
            "Completed",
            "Archived",
            "Cancelled",
            "Modified",
            "Active",
          ].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
      {goals.map((g) => (
        <details key={g.id} className="goal-history-item">
          <summary>
            {g.title}{" "}
            <small>
              {g.level} · {g.state}
            </small>
          </summary>
          <p>
            Created {dt(g.createdAt)}
            {g.completedAt
              ? " · Completed " + dt(g.completedAt)
              : g.completed
                ? " · Completion date unknown"
                : ""}
          </p>
          {g.parentId && (
            <p>Parent · {data.goals.find((p) => p.id === g.parentId)?.title}</p>
          )}
          {history.events
            .filter((e) => e.goalId === g.id)
            .map((e) => (
              <details key={e.id} className="goal-revision">
                <summary>
                  {e.action} · {dt(e.createdAt)}
                </summary>
                <dl className="goal-data">
                  {Object.entries({
                    Title: e.snapshot.title,
                    Description: e.snapshot.description,
                    "Expected outcome": e.snapshot.expectedOutcome,
                    State: e.snapshot.state,
                    Priority: e.snapshot.priority,
                    "Target date": e.snapshot.deadline,
                    "Target year": e.snapshot.targetYear,
                    Purpose: e.snapshot.purpose,
                    Direction: e.snapshot.direction,
                    Conditions: e.snapshot.conditions,
                    Milestones: e.snapshot.milestones,
                    Tracking: e.snapshot.progressNotes,
                    "Progress (%)": e.snapshot.progress,
                    "Estimated minutes": e.snapshot.estimatedMinutes,
                    "Success criteria": e.snapshot.successCriteria,
                    Note: e.snapshot.message,
                  }).map(
                    ([k, v]) =>
                      v !== null &&
                      v !== undefined &&
                      v !== "" && (
                        <div key={k}>
                          <dt>{k}</dt>
                          <dd>{v}</dd>
                        </div>
                      ),
                  )}
                </dl>
              </details>
            ))}
          {history.reviews
            .filter((r) => r.goalId === g.id)
            .map((r) => (
              <p key={r.id}>
                AI review · {r.state} · {dt(r.createdAt)} · {r.advice}{" "}
                {r.alignment}
              </p>
            ))}
          {g.state !== "Active" ? (
            <button
              className="text-btn"
              disabled={c.pending}
              onClick={() =>
                c.save(
                  "/goals/" + g.id,
                  { state: "Active", revision: g.revision },
                  "Goal reopened.",
                  "PATCH",
                )
              }
            >
              Reopen goal
            </button>
          ) : (
            <Link
              className="text-btn"
              to={
                ["Weekly", "Daily"].includes(g.level)
                  ? "/goals"
                  : "/settings?section=goal-configuration"
              }
            >
              Manage active goals
            </Link>
          )}
        </details>
      ))}
      {!goals.length && <p>No goals match this filter.</p>}
      {history.earlier.length > 0 && (
        <details className="goal-history-item">
          <summary>Workspace goal activity</summary>
          {history.earlier.map((a) => (
            <p key={a.id}>
              {dt(a.createdAt)} · {a.action}
            </p>
          ))}
        </details>
      )}
    </section>
  );
}
