import { useState, type FormEvent } from "react";
import {
  CalendarDays,
  CalendarRange,
  Check,
  Flag,
  Pencil,
  Save,
  Settings2,
  Sparkles,
} from "lucide-react";
import { Link } from "react-router-dom";
import {
  levels,
  type Goal,
  type Planning,
} from "../../../../packages/contracts/planning";
import { Button, fieldData, str, type Commands } from "./shared";

type Props = { data: Planning; c: Commands; date: string };
type Level = Goal["level"];
const detailsPlaceholder =
  "Explain exactly what you want to achieve, why this goal is important, what you expect to accomplish, and any specific requirements or conditions the AI should understand...";
const priorities = ["High", "Normal", "Low"];
const operational = (l: Level) => l === "Weekly" || l === "Daily";
function GoalForm({
  level,
  g,
  c,
  priority,
  done,
  manualProgress,
}: {
  level: Level;
  g: Goal | null;
  c: Commands;
  priority: string;
  done: () => void;
  manualProgress: boolean;
}) {
  async function submit(e: FormEvent<HTMLFormElement>) {
    const form = e.currentTarget,
      d = fieldData(e);
    const body = {
      title: str(d, "title"),
      description: str(d, "description"),
      priority: str(d, "priority"),
      expectedOutcome: str(d, "expectedOutcome"),
      deadline: str(d, "deadline") || g?.deadline || null,
      estimatedMinutes: Number(d.get("estimatedMinutes")) || null,
      targetYear: Number(d.get("targetYear")) || null,
      successCriteria: str(d, "successCriteria"),
      purpose: str(d, "purpose"),
      conditions: str(d, "conditions"),
      direction: str(d, "direction"),
      milestones: str(d, "milestones"),
      progressNotes: str(d, "progressNotes"),
      progress: Number(d.get("progress") ?? g?.progress ?? 0),
    };
    // An empty optional deadline explicitly clears a previous target.
    if (d.has("deadline") && !str(d, "deadline")) body.deadline = null;
    const saved = await c.save(
      "/goals" + (g ? "/" + g.id : ""),
      g ? { ...body, revision: g.revision } : { ...body, level },
      g ? "Goal changes saved." : "Goal saved.",
      g ? "PATCH" : "POST",
    );
    if (saved) {
      form.reset();
      done();
    }
  }
  function area(
    label: string,
    name:
      | "successCriteria"
      | "purpose"
      | "conditions"
      | "direction"
      | "milestones"
      | "progressNotes",
    required = false,
  ) {
    return (
      <label>
        {label}
        <textarea
          name={name}
          required={required}
          maxLength={1500}
          defaultValue={g?.[name] ?? ""}
          rows={2}
        />
      </label>
    );
  }
  return (
    <form className="plan-form goal-form" onSubmit={submit}>
      <label>
        Goal title
        <input
          name="title"
          required
          maxLength={150}
          defaultValue={g?.title}
          placeholder="What do you want to achieve?"
        />
      </label>
      <label>
        Detailed Goal Description
        <textarea
          className="goal-description"
          name="description"
          required
          maxLength={6000}
          rows={5}
          placeholder={detailsPlaceholder}
          defaultValue={g?.description}
        />
      </label>
      <div className="goal-fields">
        {level === "Yearly" ? (
          <label>
            Target year
            <input
              name="targetYear"
              type="number"
              min="2000"
              max="2100"
              required
              defaultValue={g?.targetYear ?? new Date().getFullYear()}
            />
          </label>
        ) : (
          <label>
            Target date{!operational(level) && " (optional)"}
            <input
              name="deadline"
              type="date"
              min="2000-01-01"
              max="2100-12-31"
              required={operational(level)}
              defaultValue={g?.deadline ?? ""}
            />
          </label>
        )}
        <label>
          Priority
          <select name="priority" defaultValue={g?.priority ?? priority}>
            {priorities.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        {level === "Daily" && (
          <label>
            Estimated time (minutes)
            <input
              type="number"
              min="1"
              max="1440"
              name="estimatedMinutes"
              required
              defaultValue={g?.estimatedMinutes ?? ""}
            />
          </label>
        )}
      </div>
      <label>
        Expected outcome
        <textarea
          name="expectedOutcome"
          rows={2}
          maxLength={1500}
          required
          defaultValue={g?.expectedOutcome}
        />
      </label>
      {level === "Weekly" &&
        area("Measurable success criteria (optional)", "successCriteria")}
      {level === "Life" && (
        <>
          {area("Reason or purpose", "purpose", true)}
          {area("Important conditions", "conditions")}
          {area("Long-term direction", "direction", true)}
        </>
      )}
      {manualProgress && level !== "Yearly" && (
        <label>
          Reported progress (%)
          <input
            type="number"
            min="0"
            max="100"
            name="progress"
            defaultValue={g?.progress ?? 0}
            required
          />
        </label>
      )}
      {level === "Yearly" && (
        <>
          {area("Important milestones", "milestones")}
          {area("How will you track progress?", "progressNotes")}
          <label>
            Reported progress (%)
            <input
              type="number"
              min="0"
              max="100"
              name="progress"
              defaultValue={g?.progress ?? 0}
              required
            />
          </label>
        </>
      )}
      <div className="actions">
        <Button pending={c.pending}>
          <Save size={16} />
          {g ? "Save changes" : "Save Goal"}
        </Button>
        {g && (
          <button type="button" onClick={done}>
            Cancel edit
          </button>
        )}
      </div>
    </form>
  );
}
function GoalCard({
  g,
  data,
  c,
  date,
  edit,
}: { g: Goal; edit: () => void } & Props) {
  const tasks = data.tasks.filter(
    (t) => t.goalId === g.id && t.status !== "Cancelled",
  );
  const progress =
    tasks.length && g.level !== "Yearly"
      ? Math.round(tasks.reduce((sum, t) => sum + t.progress, 0) / tasks.length)
      : g.progress;
  const alignment = data.consultations.find((r) => r.proposal?.goalId === g.id)
    ?.proposal?.draft.alignment;
  function transition(state: string) {
    void c.save(
      "/goals/" + g.id,
      { state, revision: g.revision },
      "Goal " + state.toLowerCase() + ".",
      "PATCH",
    );
  }
  return (
    <article className="goal-card">
      <div className="goal-card-head">
        <h4>{g.title}</h4>
        <span className="plan-badge">{g.state}</span>
      </div>
      <div className="goal-meta">
        {g.priority} priority
        {g.deadline &&
          " · " + (g.deadline < date ? "Overdue " : "Due ") + g.deadline}
        {g.targetYear && " · " + g.targetYear}
        {g.estimatedMinutes && " · " + g.estimatedMinutes + " min"}
      </div>
      <p className="goal-copy">
        {g.description || "Description not recorded."}
      </p>
      <div className="goal-progress">
        <progress
          value={progress}
          max={100}
          aria-label={g.title + " progress"}
        />
        <small>
          {progress}%{" "}
          {tasks.length && g.level !== "Yearly"
            ? "from task reports"
            : "reported"}
        </small>
      </div>
      <details>
        <summary>Goal details</summary>
        <dl className="goal-data">
          {Object.entries({
            "Expected outcome": g.expectedOutcome,
            "Success criteria": g.successCriteria,
            Purpose: g.purpose,
            Conditions: g.conditions,
            Direction: g.direction,
            Milestones: g.milestones,
            "Progress tracking": g.progressNotes,
            "AI alignment review": alignment,
          }).map(
            ([k, v]) =>
              v && (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ),
          )}
        </dl>
        <div className="actions">
          <Link to={"/assistant?goal=" + g.id} className="text-btn">
            <Sparkles size={14} />
            Review with AI
          </Link>
          <button disabled={c.pending} onClick={() => transition("Archived")}>
            Archive goal
          </button>
          <button disabled={c.pending} onClick={() => transition("Cancelled")}>
            Cancel goal
          </button>
        </div>
      </details>
      <div className="actions goal-card-actions">
        <button className="text-btn" onClick={edit}>
          <Pencil size={14} />
          Edit
        </button>
        <button
          className="text-btn"
          disabled={c.pending}
          onClick={() => transition("Completed")}
        >
          <Check size={16} />
          Mark complete
        </button>
      </div>
    </article>
  );
}
export function Goals({
  data,
  c,
  date,
  configuration = false,
}: Props & { configuration?: boolean }) {
  const [level, setLevel] = useState<Level>(
    configuration ? "Life" : data.goalPreferences.defaultGoalType,
  );
  const [editing, setEditing] = useState<Goal | null>(null);
  const shown = configuration
    ? levels.filter((l) => !operational(l))
    : (["Weekly", "Daily"] as const);
  const current = data.goals.filter(
    (g) =>
      g.state === "Active" &&
      (configuration ? !operational(g.level) : operational(g.level)),
  );
  function choose(l: Level) {
    setEditing(null);
    setLevel(l);
  }
  function edit(g: Goal) {
    setEditing(g);
    setLevel(g.level);
    window.scrollTo({ top: 0 });
  }
  return (
    <>
      <section className="panel plan-section goal-editor">
        <div className="goal-editor-heading">
          <span className="icon-box mint">
            <Flag size={19} />
          </span>
          <h2>
            {editing
              ? "Edit goal"
              : configuration
                ? "Configure an objective"
                : "Create New Goal"}
          </h2>
        </div>
        {!editing &&
          (configuration ? (
            <label>
              Objective type
              <select
                value={level}
                onChange={(e) => choose(e.target.value as Level)}
              >
                {shown.map((l) => (
                  <option value={l} key={l}>
                    {l} Goal
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <fieldset className="goal-types">
              <legend>Goal type</legend>
              <div>
                {(["Weekly", "Daily"] as const).map((l) => (
                  <button
                    type="button"
                    key={l}
                    aria-pressed={level === l}
                    onClick={() => choose(l)}
                  >
                    {l === "Weekly" ? (
                      <CalendarRange size={17} />
                    ) : (
                      <CalendarDays size={17} />
                    )}{" "}
                    {l} Goal
                  </button>
                ))}
              </div>
            </fieldset>
          ))}
        <GoalForm
          manualProgress={
            !!editing &&
            !data.tasks.some(
              (t) => t.goalId === editing.id && t.status !== "Cancelled",
            )
          }
          key={editing?.id ?? level}
          level={level}
          g={editing}
          priority={data.goalPreferences.defaultGoalPriority}
          c={c}
          done={() => setEditing(null)}
        />
      </section>
      <section
        aria-label={configuration ? "Configured goals" : "Current goals"}
        className="current-goals"
      >
        <h2>{configuration ? "Configured goals" : "Current Goals"}</h2>
        {shown
          .filter(
            (l) =>
              !configuration ||
              ["Life", "Yearly"].includes(l) ||
              current.some((g) => g.level === l),
          )
          .map((l) => (
            <div key={l}>
              <h3>
                {l} Goals{" "}
                <span>{current.filter((g) => g.level === l).length}</span>
              </h3>
              {current.some((g) => g.level === l) ? (
                <div className="goal-cards">
                  {current
                    .filter((g) => g.level === l)
                    .map((g) => (
                      <GoalCard
                        key={g.id}
                        g={g}
                        data={data}
                        c={c}
                        date={date}
                        edit={() => edit(g)}
                      />
                    ))}
                </div>
              ) : (
                <p className="goal-empty">No active {l.toLowerCase()} goals.</p>
              )}
            </div>
          ))}
      </section>
      {configuration && (
        <section className="panel plan-section">
          <div className="goal-editor-heading">
            <Settings2 size={18} />
            <h2>Goal preferences</h2>
          </div>
          <form
            className="plan-form"
            onSubmit={(e) => {
              const d = fieldData(e);
              void c.save(
                "/goal-preferences",
                Object.fromEntries(d),
                "Goal preferences saved.",
                "PUT",
              );
            }}
          >
            <div className="goal-fields">
              <label>
                Default goal type
                <select
                  name="defaultGoalType"
                  defaultValue={data.goalPreferences.defaultGoalType}
                >
                  <option>Weekly</option>
                  <option>Daily</option>
                </select>
              </label>
              <label>
                Default priority
                <select
                  name="defaultGoalPriority"
                  defaultValue={data.goalPreferences.defaultGoalPriority}
                >
                  {priorities.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </label>
            </div>
            <Button pending={c.pending}>Save goal preferences</Button>
          </form>
        </section>
      )}
    </>
  );
}
