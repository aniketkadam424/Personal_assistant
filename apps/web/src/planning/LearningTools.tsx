import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { request } from "../client";
import { Section, fieldData, str } from "./shared";
import {
  exercises,
  type ExerciseId,
} from "../../../../packages/contracts/exercises";
import {
  assessmentPassScore,
  type PersonalRecord,
} from "../../../../packages/contracts/memory";
export function AssessmentTools({
  row,
  tasks = [],
}: {
  row?: PersonalRecord;
  tasks?: { id: string; title: string }[];
}) {
  const [exercise, setExercise] = useState<ExerciseId>("positives");
  const [taskId, setTaskId] = useState("");
  const selectedTask = tasks.find((t) => t.id === taskId);
  const cache = useQueryClient(),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [error, setError] = useState("");
  async function submit(path: string, body: unknown, label: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await request<PersonalRecord>(path, "POST", body);
      await Promise.all(
        ["personal-records", "eligibility", "performance-period"].map((k) =>
          cache.invalidateQueries({ queryKey: [k] }),
        ),
      );
      setNotice(
        saved.evaluation?.total !== undefined
          ? saved.evaluation.passed +
              " of " +
              saved.evaluation.total +
              " tests passed."
          : label,
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const feedback = (
    <>
      {busy && <p role="status">Working locally…</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </>
  );
  if (row) {
    const e = row.evaluation;
    if (!e) return null;
    return (
      <>
        {e.codeFeedback && (
          <p>
            <strong>Code review</strong> · {e.codeFeedback}
          </p>
        )}
        {e.phase === "Open" ? (
          <form
            className="plan-form"
            onSubmit={(ev) => {
              const f = fieldData(ev);
              void submit(
                "/assessments/" + row.id + "/answer",
                { response: str(f, "response"), revision: row.revision },
                "Answer reviewed.",
              );
            }}
          >
            <label>
              Your answer
              <textarea name="response" maxLength={1400} required />
            </label>
            <button disabled={busy} className="primary">
              Evaluate answer locally
            </button>
          </form>
        ) : (
          <>
            <p>{e.feedback}</p>
            {e.followup &&
              row.score !== null &&
              row.score < assessmentPassScore && (
                <p>
                  Review the feedback, then use the follow-up for reassessment.
                </p>
              )}
            {e.total !== undefined && (
              <p>
                {e.passed} of {e.total} tests passed ·{" "}
                {row.verifiedAt ? "Backend verified" : "Practice needed"}
              </p>
            )}
            {e.results && (
              <details>
                <summary>Test cases and expected outputs</summary>
                <ul>
                  {e.results.map((r, i) => (
                    <li key={i}>
                      {JSON.stringify(r.values)} → expected {r.expected}, got{" "}
                      {r.actual} · {r.passed ? "Passed" : "Revise"}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {e.explanation && (
              <p>Implementation explanation · {e.explanation}</p>
            )}
            {row.kind === "Practical assessment" && (
              <button
                disabled={busy}
                onClick={() =>
                  submit(
                    "/assessments/questions",
                    {
                      mode: "Technical interview",
                      topic: row.title,
                      priorId: row.id,
                    },
                    "Code review and follow-up added to your assessments.",
                  )
                }
              >
                Review code and start interview
              </button>
            )}
            {e.followup && (
              <>
                <p>Follow-up · {e.followup}</p>
                <button
                  disabled={busy}
                  onClick={() =>
                    submit(
                      "/assessments/questions",
                      {
                        mode: "Technical interview",
                        topic: e.followup,
                        priorId: row.id,
                      },
                      "Follow-up ready.",
                    )
                  }
                >
                  Continue interview
                </button>
              </>
            )}
          </>
        )}
        {feedback}
      </>
    );
  }
  return (
    <Section title="Practice and assessment">
      <form
        className="plan-form"
        onSubmit={(e) => {
          const f = fieldData(e);
          void submit(
            "/assessments/questions",
            {
              mode: str(f, "mode"),
              topic: selectedTask?.title ?? str(f, "topic"),
              taskId: selectedTask?.id,
            },
            "Question added to your recorded history.",
          );
        }}
      >
        <div className="fields">
          <label>
            Practice format
            <select name="mode">
              <option>Conceptual</option>
              <option>Technical interview</option>
            </select>
          </label>
          {!selectedTask && (
            <label>
              Learning topic
              <input name="topic" required maxLength={150} />
            </label>
          )}
        </div>
        {tasks.length > 0 && (
          <label>
            Verify a task (optional)
            <select
              name="taskId"
              value={taskId}
              onChange={(e) => setTaskId(e.target.value)}
            >
              <option value="">General practice</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
            <small>
              The local model will assess understanding of the selected task.
            </small>
          </label>
        )}
        <button className="primary" disabled={busy}>
          Generate local question
        </button>
      </form>
      <details>
        <summary>JavaScript coding exercise</summary>
        <label>
          Exercise
          <select
            value={exercise}
            onChange={(e) => setExercise(e.target.value as ExerciseId)}
          >
            <option value="positives">
              Foundation · {exercises.positives.title}
            </option>
            <option value="streak">Advanced · {exercises.streak.title}</option>
          </select>
        </label>
        <p>
          {exercises[exercise].instruction} Example input and expected output ·{" "}
          <code>{exercises[exercise].example}</code>
        </p>
        <form
          className="plan-form"
          onSubmit={(e) => {
            const f = fieldData(e);
            void submit(
              "/assessments/practical",
              {
                source: str(f, "source"),
                exercise,
                explanation: str(f, "explanation"),
              },
              "Graded.",
            );
          }}
        >
          <label>
            Function body
            <textarea name="source" required maxLength={1800} />
          </label>
          <label>
            Explain your implementation (optional)
            <textarea name="explanation" maxLength={650} />
          </label>
          <button disabled={busy} className="primary">
            Run local tests
          </button>
        </form>
      </details>
      {feedback}
    </Section>
  );
}
