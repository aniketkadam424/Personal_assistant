import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  statuses,
  reasons,
  type Planning,
  type Task,
} from "../../../../packages/contracts/planning";
import { Button, Section, str, fieldData, type Commands } from "./shared";
type Props = { data: Planning; c: Commands; date: string };
function Review({ t, c }: { t: Task; c: Commands }) {
  return (
    <form
      className="plan-form"
      onSubmit={async (e) => {
        const d = fieldData(e);
        await c.save(
          "/tasks/" + t.id + "/review",
          {
            reason: str(d, "reason"),
            explanation: str(d, "explanation"),
            minutes: Number(d.get("minutes")),
          },
          "Review saved. Reassess the weekly plan before scheduling.",
        );
      }}
    >
      <label>
        Why was this missed?
        <select name="reason">
          {reasons.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
      </label>
      <label>
        What happened?
        <input name="explanation" maxLength={150} required />
      </label>
      <label>
        Revised estimate (minutes)
        <input
          name="minutes"
          type="number"
          min="1"
          max="1440"
          defaultValue={t.minutes}
          required
        />
      </label>
      <Button pending={c.pending}>Save review and reopen task</Button>
    </form>
  );
}
export function Tasks({ data, c }: Props) {
  const [editing, setEditing] = useState<Task | null>(null);
  const [filter, setFilter] = useState("All");
  async function submit(e: FormEvent<HTMLFormElement>) {
    const f = e.currentTarget,
      d = fieldData(e);
    const body = {
      title: str(d, "title"),
      description: str(d, "description"),
      goalId: str(d, "goalId"),
      category: str(d, "category"),
      priority: str(d, "priority"),
      minutes: Number(d.get("minutes")),
      deadline: str(d, "deadline") || null,
      fixedDate: str(d, "fixedDate") || null,
      fixedTime: str(d, "fixedTime") || null,
      verification: d.has("verification"),
      dependencies: d.getAll("dependencies").map(String),
    };
    if (
      await c.save(
        "/tasks" + (editing ? "/" + editing.id : ""),
        body,
        editing ? "Task updated." : "Task added.",
        editing ? "PUT" : "POST",
      )
    ) {
      f.reset();
      setEditing(null);
    }
  }
  const activeGoals = data.goals.filter((g) => g.state === "Active");
  return (
    <>
      <Section title={editing ? "Edit task" : "Add a task"}>
        {!activeGoals.length ? (
          <p>
            <Link to="/goals">Create an active goal</Link> to give your first
            task a purpose.
          </p>
        ) : (
          <form
            key={editing?.id ?? "new"}
            onSubmit={submit}
            className="plan-form"
          >
            <label>
              Task title
              <input
                name="title"
                defaultValue={editing?.title}
                required
                maxLength={150}
              />
            </label>
            <div className="fields">
              <label>
                Goal
                <select name="goalId" defaultValue={editing?.goalId}>
                  {activeGoals.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Estimate (minutes)
                <input
                  name="minutes"
                  type="number"
                  min="1"
                  max="1440"
                  defaultValue={editing?.minutes ?? 30}
                  required
                />
              </label>
              <label>
                Priority
                <select
                  name="priority"
                  defaultValue={editing?.priority ?? "Normal"}
                >
                  {["High", "Normal", "Low"].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
            </div>
            <details open={editing ? true : undefined}>
              <summary>Details, timing & prerequisites</summary>
              <div className="plan-form">
                <label>
                  Description
                  <textarea
                    name="description"
                    maxLength={1500}
                    defaultValue={editing?.description}
                  />
                </label>
                <div className="fields">
                  <label>
                    Category
                    <input
                      name="category"
                      required
                      maxLength={150}
                      defaultValue={editing?.category ?? "Personal"}
                    />
                  </label>
                  <label>
                    Deadline
                    <input
                      name="deadline"
                      type="date"
                      defaultValue={editing?.deadline ?? ""}
                    />
                  </label>
                </div>
                <div className="fields">
                  <label>
                    Fixed date
                    <input
                      type="date"
                      name="fixedDate"
                      defaultValue={editing?.fixedDate ?? ""}
                    />
                  </label>
                  <label>
                    Fixed start
                    <input
                      type="time"
                      name="fixedTime"
                      defaultValue={editing?.fixedTime ?? ""}
                    />
                  </label>
                </div>
                <label className="tick">
                  <input
                    type="checkbox"
                    name="verification"
                    defaultChecked={editing?.verification}
                  />
                  Requires learning verification
                </label>
                {data.tasks.length > 0 && (
                  <fieldset>
                    <legend>Prerequisites</legend>
                    {data.tasks
                      .filter((t) => t.id !== editing?.id)
                      .map((t) => (
                        <label className="tick" key={t.id}>
                          <input
                            type="checkbox"
                            name="dependencies"
                            value={t.id}
                            defaultChecked={editing?.dependencies.includes(
                              t.id,
                            )}
                          />
                          {t.title}
                        </label>
                      ))}
                  </fieldset>
                )}
              </div>
            </details>
            <div className="actions">
              <Button pending={c.pending}>
                {editing ? "Save task changes" : "Add task"}
              </Button>
              {editing && (
                <button type="button" onClick={() => setEditing(null)}>
                  Cancel edit
                </button>
              )}
            </div>
          </form>
        )}
      </Section>
      <Section title="Task list">
        <label>
          Show status
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            {["All", ...statuses].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        {data.tasks
          .filter((t) => filter === "All" || filter === t.status)
          .map((t) => (
            <article className="task-item" key={t.id}>
              <div className="work-row">
                <div>
                  <strong>{t.title}</strong>
                  <p>
                    {data.goals.find((g) => g.id === t.goalId)?.title} ·{" "}
                    {t.minutes} min · {t.priority} priority · {t.status}
                  </p>
                </div>
                <button
                  className="text-btn"
                  onClick={() => {
                    setEditing(t);
                    window.scrollTo(0, 0);
                  }}
                >
                  Edit
                </button>
              </div>
              <details>
                <summary>Task details and progress</summary>
                <p>{t.description}</p>
                <p>
                  {t.category} · {t.progress}% reported ·{" "}
                  {t.fixedDate ? t.fixedDate + " " + t.fixedTime : "Flexible"}
                  {t.deadline ? " · Due " + t.deadline : ""}
                  {t.verification ? " · Verification required" : ""}
                </p>
                {t.dependencies.length > 0 && (
                  <p>
                    Requires{" "}
                    {t.dependencies
                      .map((id) => data.tasks.find((d) => d.id === id)?.title)
                      .join(", ")}
                  </p>
                )}
                {t.status === "Missed" ? (
                  <Review t={t} c={c} />
                ) : (
                  <form
                    className="fields"
                    key={t.status + t.progress}
                    onSubmit={async (e) => {
                      const d = fieldData(e);
                      await c.save(
                        "/tasks/" + t.id + "/status",
                        {
                          status: str(d, "status"),
                          progress: Number(d.get("progress")),
                        },
                        "Task progress saved.",
                      );
                    }}
                  >
                    <label>
                      Status
                      <select name="status" defaultValue={t.status}>
                        {statuses.map((s) => (
                          <option key={s}>{s}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Reported progress (%)
                      <input
                        type="number"
                        min="0"
                        max="100"
                        name="progress"
                        defaultValue={t.progress}
                        required
                      />
                    </label>
                    <Button pending={c.pending}>Update progress</Button>
                  </form>
                )}
                {t.reviews.map((r, i) => (
                  <p key={i}>
                    <b>{r.reason}</b> · {r.explanation}. {r.adjustment}
                  </p>
                ))}
              </details>
            </article>
          ))}
        {!data.tasks.some((t) => filter === "All" || filter === t.status) && (
          <p>No matching tasks.</p>
        )}
      </Section>
    </>
  );
}
