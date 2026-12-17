import { AssessmentTools } from "./LearningTools";
import { EligibilityPanel, PolicyFields, emptyPolicy } from "./Discipline";
import { useState, type FormEvent } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Temporal } from "@js-temporal/polyfill";
import type { Planning } from "../../../../packages/contracts/planning";
import type { CalendarFeed } from "../../../../packages/contracts/calendar";
import {
  assessmentKinds,
  restrictionPolicy,
  recordKinds,
  timeKinds,
  type PersonalRecord,
  type RecordInput,
  type RecordKind,
} from "../../../../packages/contracts/memory";
import { request } from "../client";
import { Section } from "./shared";

export const moduleKinds: Record<string, readonly RecordKind[]> = {
  "/time": timeKinds,
  "/mistakes": ["Mistake"],
  "/assessments": assessmentKinds,
  "/discipline": ["Restriction"],
};
type Seed = {
  kind: RecordKind;
  title: string;
  details: string;
  turnId: string;
};
export function PersonalMemory({
  data,
  path,
  date,
}: {
  data: Planning;
  path: string;
  date: string;
}) {
  const cache = useQueryClient(),
    location = useLocation(),
    navigate = useNavigate();
  const seed = location.state?.memory as Seed | undefined;
  const allowed = moduleKinds[path] ?? recordKinds;
  const [filter, setFilter] = useState<RecordKind | "">(
    allowed.length === 1 ? allowed[0] : "",
  );
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<PersonalRecord | null>(null);
  const [writing, setWriting] = useState(!!seed);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const blank = (kind: RecordKind): RecordInput => ({
    kind,
    title: "",
    details: "",
    recordedOn: date,
    minutes: null,
    answer: null,
    score: null,
    goalId: null,
    taskId: null,
    eventId: null,
    turnId: null,
  });
  const [policy, setPolicy] = useState(emptyPolicy);
  const [form, setForm] = useState<RecordInput>(() => ({
    ...blank(allowed[0]),
    ...seed,
  }));
  const kinds = filter ? [filter] : allowed;
  const list = useInfiniteQuery({
    queryKey: ["personal-records", path, filter, search],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const q = new URLSearchParams({ kinds: kinds.join(","), search });
      if (pageParam) q.set("before", pageParam);
      return request<{ records: PersonalRecord[]; older: string | null }>(
        "/memory?" + q,
      );
    },
    getNextPageParam: (p) => p.older ?? undefined,
  });
  const day = Temporal.PlainDate.from(
    /^\d{4}-\d{2}-\d{2}$/.test(form.recordedOn) ? form.recordedOn : date,
  );
  const events = useQuery({
    queryKey: ["memory-events", day.toString()],
    enabled: writing,
    queryFn: () =>
      request<CalendarFeed>(
        "/calendar?from=" +
          day.subtract({ days: 30 }).toString() +
          "&until=" +
          day.add({ days: 31 }).toString(),
      ),
  });
  const field = <K extends keyof RecordInput>(key: K, value: RecordInput[K]) =>
    setForm((v) => ({ ...v, [key]: value }));
  function start(row?: PersonalRecord) {
    setEditing(row ?? null);
    setPolicy(row?.policy ? restrictionPolicy.parse(row.policy) : emptyPolicy);
    if (row) {
      const { id, revision, updatedAt, ...rest } = row;
      const values = blank(row.kind);
      for (const k of Object.keys(values) as (keyof RecordInput)[])
        Object.assign(values, { [k]: rest[k] });
      setForm(values);
    } else setForm(blank(filter || allowed[0]));
    setWriting(true);
    setError("");
    setNotice("");
  }
  function close() {
    setWriting(false);
    setEditing(null);
    if (seed)
      navigate(location.pathname + location.search, {
        replace: true,
        state: null,
      });
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await request(
        "/memory" + (editing ? "/" + editing.id : ""),
        editing ? "PUT" : "POST",
        {
          record: form,
          revision: editing?.revision,
          policy: form.kind === "Restriction" ? policy : undefined,
        },
      );
      await cache.invalidateQueries({ queryKey: ["personal-records"] });
      await cache.invalidateQueries({ queryKey: ["performance-period"] });
      await Promise.all(
        ["eligibility", "discipline-history"].map((k) =>
          cache.invalidateQueries({ queryKey: [k] }),
        ),
      );
      close();
      setNotice("Record saved.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove(row: PersonalRecord) {
    if (!window.confirm("Delete this personal record from Dayframe memory?"))
      return;
    setBusy(true);
    setError("");
    try {
      await request("/memory/" + row.id, "DELETE", { revision: row.revision });
      await cache.invalidateQueries({ queryKey: ["personal-records"] });
      await cache.invalidateQueries({ queryKey: ["performance-period"] });
      await Promise.all(
        ["eligibility", "discipline-history"].map((k) =>
          cache.invalidateQueries({ queryKey: [k] }),
        ),
      );
      if (editing?.id === row.id) close();
      setNotice("Record deleted.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {path === "memory" && (
        <p>
          <Link to="/assistant">Back to conversation</Link>
        </p>
      )}
      {path === "/discipline" && (
        <p>
          Simulate timed access to your apps and websites using your approved
          daily plan, study logs and learning results. Device blocking belongs
          to the macOS phase.
        </p>
      )}
      {path === "/assessments" && (
        <AssessmentTools tasks={data.tasks.filter((t) => t.verification)} />
      )}
      {path === "/discipline" && <EligibilityPanel />}
      <Section
        title={
          writing
            ? editing
              ? "Edit record"
              : "New record"
            : path === "/discipline"
              ? "Manage restrictions"
              : "Personal records"
        }
      >
        {writing ? (
          <form className="plan-form" onSubmit={save}>
            <div className="fields">
              <label>
                Record type
                <select
                  value={form.kind}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      kind: e.target.value as RecordKind,
                      minutes: null,
                      score: null,
                      answer: null,
                    })
                  }
                >
                  {allowed.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <label>
                Date
                <input
                  type="date"
                  required
                  value={form.recordedOn}
                  onChange={(e) => field("recordedOn", e.target.value)}
                />
              </label>
            </div>
            <label>
              {assessmentKinds.includes(form.kind)
                ? "Assessment question or practical task"
                : form.kind === "Restriction"
                  ? "Application or website name"
                  : "Title"}
              <input
                required
                maxLength={150}
                value={form.title}
                onChange={(e) => field("title", e.target.value)}
              />
            </label>
            <label>
              {form.kind === "Mistake"
                ? "What happened and what you learned"
                : "Details"}
              <textarea
                aria-label={
                  form.kind === "Mistake"
                    ? "What happened and what you learned"
                    : "Details"
                }
                maxLength={1800}
                value={form.details}
                onChange={(e) => field("details", e.target.value)}
              />
            </label>
            {timeKinds.includes(form.kind) && (
              <label>
                Actual minutes
                <input
                  type="number"
                  required
                  min={1}
                  max={1440}
                  value={form.minutes ?? ""}
                  onChange={(e) =>
                    field(
                      "minutes",
                      e.target.value ? Number(e.target.value) : null,
                    )
                  }
                />
              </label>
            )}
            {assessmentKinds.includes(form.kind) && (
              <>
                <label>
                  Your answer or submission notes
                  <textarea
                    value={form.answer ?? ""}
                    maxLength={1800}
                    onChange={(e) => field("answer", e.target.value || null)}
                  />
                </label>
                <label>
                  Reported score (%)
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={form.score ?? ""}
                    onChange={(e) =>
                      field(
                        "score",
                        e.target.value ? Number(e.target.value) : null,
                      )
                    }
                  />
                </label>
              </>
            )}
            {form.kind === "Restriction" && (
              <PolicyFields value={policy} onChange={setPolicy} />
            )}
            <div className="fields">
              <label>
                Related goal
                <select
                  value={form.goalId ?? ""}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      goalId: e.target.value || null,
                      taskId: null,
                    })
                  }
                >
                  <option value="">None</option>
                  {data.goals.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Related task
                <select
                  value={form.taskId ?? ""}
                  onChange={(e) => field("taskId", e.target.value || null)}
                >
                  <option value="">None</option>
                  {data.tasks
                    .filter((t) => !form.goalId || t.goalId === form.goalId)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Nearby calendar event
                <select
                  value={form.eventId ?? ""}
                  onChange={(e) => field("eventId", e.target.value || null)}
                >
                  <option value="">None</option>
                  {form.eventId &&
                    !events.data?.events.some((e) => e.id === form.eventId) && (
                      <option value={form.eventId}>Linked event</option>
                    )}
                  {events.data?.events.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.title} · {e.startsAt.slice(0, 10)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {events.isError && <p role="alert">{events.error.message}</p>}
            <div className="actions">
              <button disabled={busy} className="primary">
                Save record
              </button>
              <button type="button" onClick={close}>
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <button className="primary" onClick={() => start()}>
            {path === "/discipline" ? "Add restriction" : "Add record"}
          </button>
        )}
      </Section>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <Section title="Recorded history">
        <div className="fields">
          <label>
            Search records
            <input
              type="search"
              value={search}
              maxLength={150}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          {allowed.length > 1 && (
            <label>
              Record type filter
              <select
                value={filter}
                onChange={(e) => setFilter(e.target.value as RecordKind | "")}
              >
                <option value="">All types</option>
                {allowed.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        {list.isPending ? (
          <p role="status">Loading records…</p>
        ) : list.isError ? (
          <p role="alert">
            {list.error.message}{" "}
            <button onClick={() => list.refetch()}>Retry</button>
          </p>
        ) : !list.data.pages[0].records.length ? (
          <p>No matching records.</p>
        ) : (
          list.data.pages
            .flatMap((p) => p.records)
            .map((row) => (
              <article className="version" key={row.id}>
                <h3>{row.title}</h3>
                <small>
                  {row.kind} · {row.recordedOn} ·{" "}
                  {row.verifiedAt
                    ? "Backend verified"
                    : row.evaluation
                      ? "Local evaluation"
                      : "Owner recorded"}
                </small>
                <p>{row.details}</p>
                {row.answer && <p>{row.answer}</p>}
                {row.score !== null && (
                  <p>
                    {row.evaluation ? "Score" : "Reported score"} · {row.score}%
                  </p>
                )}
                {row.minutes !== null && <p>{row.minutes} minutes logged</p>}
                <AssessmentTools row={row} />
                <div className="actions">
                  <button onClick={() => start(row)}>Edit record</button>
                  <button disabled={busy} onClick={() => remove(row)}>
                    Delete record
                  </button>
                </div>
              </article>
            ))
        )}
        {list.hasNextPage && (
          <button
            disabled={list.isFetchingNextPage}
            onClick={() => list.fetchNextPage()}
          >
            Load earlier records
          </button>
        )}
      </Section>
    </>
  );
}
