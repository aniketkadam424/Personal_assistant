import { AssistantChat } from "./AssistantChat";
import { ChevronDown, Route, UserRound } from "lucide-react";
import type { Planning } from "../../../../packages/contracts/planning";
import { Section, Button, fieldData, str, type Commands } from "./shared";
import { Link, useSearchParams } from "react-router-dom";
export function Assistant({
  data,
  c,
  timezone,
}: {
  data: Planning;
  c: Commands;
  timezone: string;
}) {
  const p = data.profile;
  const [params] = useSearchParams();
  const parents = data.goals.filter((g) => g.state === "Active");
  return (
    <>
      <AssistantChat data={data} timezone={timezone} />
      <details className="panel plan-section assistant-tool">
        <summary>
          <UserRound size={18} />
          Growth profile
          <ChevronDown size={16} />
        </summary>
        <form
          className="plan-form"
          onSubmit={async (e) => {
            const d = fieldData(e);
            await c.save(
              "/growth-profile/details",
              {
                target: str(d, "target"),
                skills: str(d, "skills"),
                experience: str(d, "experience"),
              },
              "Growth profile saved.",
              "PUT",
            );
          }}
        >
          <label>
            What do you want to achieve?
            <input
              required
              name="target"
              maxLength={1500}
              defaultValue={p?.target}
            />
          </label>
          <label>
            Current skills
            <textarea
              required
              name="skills"
              maxLength={1500}
              defaultValue={p?.skills}
            />
          </label>
          <label>
            Relevant experience
            <textarea
              required
              name="experience"
              maxLength={1500}
              defaultValue={p?.experience}
            />
          </label>
          <Button pending={c.pending}>Save growth profile</Button>
        </form>
      </details>
      <details
        className="panel plan-section assistant-tool"
        open={params.has("goal") || undefined}
      >
        <summary>
          <Route size={18} />
          Request a roadmap
          <ChevronDown size={16} />
        </summary>
        {!p?.target && (
          <p>Save your growth profile to personalize your roadmap.</p>
        )}
        {!p?.aiEnabled && (
          <p>
            Enable local AI in{" "}
            <Link to="/settings?section=ai">AI Configuration</Link> to request a
            roadmap.
          </p>
        )}
        {!data.aiConfigured && (
          <p>
            Connect a local Ollama model in AI Configuration to request a
            roadmap.
          </p>
        )}
        {!parents.length && (
          <p>
            <Link to="/goals">Create a goal</Link> before requesting a roadmap.
          </p>
        )}
        <form
          className="plan-form"
          onSubmit={async (e) => {
            const d = fieldData(e);
            await c.save(
              "/assistant/roadmaps",
              { goalId: str(d, "goalId"), question: str(d, "question") },
              "Roadmap ready for review.",
            );
          }}
        >
          <label>
            Approved goal
            <select
              name="goalId"
              defaultValue={params.get("goal") ?? undefined}
              required
            >
              {parents.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            What would you like help planning?
            <textarea
              name="question"
              defaultValue={
                params.has("goal")
                  ? "Review alignment, feasibility and next steps for this goal."
                  : ""
              }
              maxLength={1200}
              required
            />
          </label>
          <button
            className="primary"
            disabled={
              c.pending ||
              !p?.aiEnabled ||
              !p.target ||
              !data.aiConfigured ||
              !parents.length
            }
          >
            {c.pending ? "Working…" : "Request roadmap"}
          </button>
        </form>
      </details>
      <Section title="Recent roadmap requests">
        {!data.consultations.length && <p>No saved requests.</p>}
        {data.consultations.map((r) => (
          <article key={r.id} className="version">
            <strong>{r.question}</strong>
            <p>
              <span className="plan-badge">{r.state}</span>
            </p>
            <p>{r.advice}</p>
            {r.proposal && (
              <>
                {r.proposal.draft.monthly && (
                  <h3>{r.proposal.draft.monthly}</h3>
                )}
                {r.proposal.draft.weekly && (
                  <p>Weekly goal · {r.proposal.draft.weekly}</p>
                )}
                {Object.entries({
                  Alignment: r.proposal.draft.alignment,
                  Priority: r.proposal.draft.prioritySuggestion,
                  "Completion evidence": r.proposal.draft.progressEvidence,
                  "Assessment question": r.proposal.draft.assessmentPrompt,
                }).map(
                  ([label, value]) =>
                    value && (
                      <p key={label}>
                        <b>{label}</b> · {value}
                      </p>
                    ),
                )}
                <ul>
                  {r.proposal.draft.tasks.map((t, i) => (
                    <li key={i}>
                      {t.title} · {t.minutes} min estimated
                    </li>
                  ))}
                </ul>
              </>
            )}
            <div className="actions">
              {r.state === "Proposed" && (
                <button
                  disabled={c.pending}
                  className="primary"
                  onClick={() =>
                    c.save(
                      "/assistant/roadmaps/" + r.id + "/approve",
                      {},
                      "Roadmap added to Goals and Tasks.",
                    )
                  }
                >
                  Approve goals and tasks
                </button>
              )}
              <button
                disabled={c.pending || r.state === "Requested"}
                onClick={() =>
                  c.save(
                    "/assistant/roadmaps/" + r.id,
                    {},
                    "Saved request removed.",
                    "DELETE",
                  )
                }
              >
                Remove request
              </button>
            </div>
          </article>
        ))}
      </Section>
    </>
  );
}
