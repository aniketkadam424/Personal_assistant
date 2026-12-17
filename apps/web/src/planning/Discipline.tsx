import { useState } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  assessmentPassScore,
  focusModes,
  type DisciplineEventItem,
  type DisciplineOverview,
  type Policy,
} from "../../../../packages/contracts/memory";
import { request } from "../client";
import { fieldData, Section, str } from "./shared";

export const emptyPolicy: Policy = {
  enabled: true,
  hostname: null,
  useGlobalStudy: true,
  minTaskPercent: 80,
  minStudyMinutes: 30,
  accessMinutes: 15,
  requireVerified: true,
  maxDistractionMinutes: null,
};

export function PolicyFields({
  value,
  onChange,
}: {
  value: Policy;
  onChange: (p: Policy) => void;
}) {
  const field = <K extends keyof Policy>(key: K, v: Policy[K]) =>
    onChange({ ...value, [key]: v });
  return (
    <fieldset className="plan-form">
      <legend>Access conditions</legend>
      <div className="fields">
        <label>
          Target type
          <select
            value={value.hostname === null ? "app" : "website"}
            onChange={(e) =>
              field("hostname", e.target.value === "app" ? null : "")
            }
          >
            <option value="app">Application</option>
            <option value="website">Website</option>
          </select>
        </label>
        {value.hostname !== null && (
          <label>
            Website hostname
            <input
              value={value.hostname}
              required
              placeholder="video.example.com"
              maxLength={253}
              onChange={(e) => field("hostname", e.target.value)}
            />
          </label>
        )}
        <label>
          Required task completion (%)
          <input
            type="number"
            required
            min={0}
            max={100}
            value={value.minTaskPercent}
            onChange={(e) => field("minTaskPercent", Number(e.target.value))}
          />
        </label>
        <label>
          Access window (minutes)
          <input
            type="number"
            required
            min={1}
            max={1440}
            value={value.accessMinutes}
            onChange={(e) => field("accessMinutes", Number(e.target.value))}
          />
        </label>
        <label>
          Study requirement
          <select
            value={value.useGlobalStudy ? "global" : "custom"}
            onChange={(e) =>
              field("useGlobalStudy", e.target.value === "global")
            }
          >
            <option value="global">Shared daily minimum</option>
            <option value="custom">Custom minimum</option>
          </select>
        </label>
        {!value.useGlobalStudy && (
          <label>
            Minimum study minutes
            <input
              type="number"
              required
              min={0}
              max={1440}
              value={value.minStudyMinutes}
              onChange={(e) => field("minStudyMinutes", Number(e.target.value))}
            />
          </label>
        )}
        <label>
          Distraction limit (optional minutes)
          <input
            type="number"
            min={0}
            max={1440}
            value={value.maxDistractionMinutes ?? ""}
            onChange={(e) =>
              field(
                "maxDistractionMinutes",
                e.target.value ? Number(e.target.value) : null,
              )
            }
          />
        </label>
        <label>
          Learning verification
          <select
            value={value.requireVerified ? "coding" : "either"}
            onChange={(e) =>
              field("requireVerified", e.target.value === "coding")
            }
          >
            <option value="coding">Passed coding tests</option>
            <option value="either">
              Passed coding tests or local assessment
            </option>
          </select>
        </label>
      </div>
      <label className="tick">
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={(e) => field("enabled", e.target.checked)}
        />
        Enable this restriction
      </label>
    </fieldset>
  );
}

function History({ timezone }: { timezone: string }) {
  const history = useInfiniteQuery({
    queryKey: ["discipline-history"],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      request<{ events: DisciplineEventItem[]; older: string | null }>(
        "/discipline/history" + (pageParam ? "?before=" + pageParam : ""),
      ),
    getNextPageParam: (p) => p.older ?? undefined,
  });
  const time = (s: string) =>
    new Date(s).toLocaleString(undefined, {
      timeZone: timezone,
      dateStyle: "medium",
      timeStyle: "short",
    });
  return (
    <div>
      {history.isPending ? (
        <p>Loading history…</p>
      ) : history.isError ? (
        <p role="alert">{history.error.message}</p>
      ) : history.data.pages[0].events.length === 0 ? (
        <p>Access decisions and policy changes will appear here.</p>
      ) : (
        history.data.pages
          .flatMap((p) => p.events)
          .map((e) => (
            <article key={e.id} className="version">
              <strong>
                {e.title} · {e.action}
              </strong>
              <small>{time(e.createdAt)}</small>
              <p>{e.detail}</p>
              {e.expiresAt && (
                <small>
                  {e.endedAt
                    ? "Ended " + time(e.endedAt)
                    : "Window ends " + time(e.expiresAt)}
                </small>
              )}
            </article>
          ))
      )}
      {history.hasNextPage && (
        <button
          disabled={history.isFetchingNextPage}
          onClick={() => history.fetchNextPage()}
        >
          Earlier decisions
        </button>
      )}
    </div>
  );
}

export function EligibilityPanel() {
  const cache = useQueryClient();
  const q = useQuery({
    queryKey: ["eligibility"],
    queryFn: () => request<DisciplineOverview>("/discipline/eligibility"),
    refetchOnMount: "always",
    refetchInterval: (q) =>
      q.state.data?.rules.some((r) => r.session) ? 5000 : 60000,
  });
  const [busy, setBusy] = useState(false),
    [feedback, setFeedback] = useState(""),
    [error, setError] = useState("");
  async function change(
    path: string,
    method: string,
    body: unknown,
    label: string,
  ) {
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      const result = await request<
        { action: string; detail?: string } | undefined
      >(path, method, body);
      setFeedback(
        result
          ? result.action + (result.detail ? " · " + result.detail : "")
          : label,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      await Promise.all(
        ["eligibility", "discipline-history"].map((k) =>
          cache.invalidateQueries({ queryKey: [k] }),
        ),
      );
      setBusy(false);
    }
  }
  if (q.isPending)
    return (
      <Section title="Today's access">
        <p role="status">Loading discipline settings…</p>
      </Section>
    );
  if (q.isError)
    return (
      <Section title="Today's access">
        <p role="alert">{q.error.message}</p>
        <button onClick={() => q.refetch()}>Retry</button>
      </Section>
    );
  const { actual, settings, timezone, revision, rules } = q.data;
  return (
    <>
      <Section title="Today's access">
        <small>
          {actual.date} · {timezone} · {settings.mode}
        </small>
        <div className="discipline-metrics">
          <div>
            <strong>
              {actual.completed} / {actual.planned}
            </strong>
            <small>Approved tasks complete</small>
          </div>
          <div>
            <strong>{actual.studyMinutes} min</strong>
            <small>Study logged</small>
          </div>
          <div>
            <strong>{actual.distractionMinutes} min</strong>
            <small>Distraction and entertainment</small>
          </div>
        </div>
        <p>
          Coding tests {actual.verified ? "passed" : "pending"} · Local
          assessment {actual.reviewed ? "passed" : "pending"}. Tasks marked for
          verification count after a passing assessment linked to that task.
        </p>
        <p className="actions">
          <Link to="/assessments">Take an assessment</Link>
          <Link to="/time">Log study time</Link>
        </p>
        {rules.length === 0 && (
          <p>
            Add an application or website below to simulate its access
            conditions.
          </p>
        )}
        {rules.map((r) => (
          <article className="version" key={r.id}>
            <h3>{r.title}</h3>
            <small>
              {r.policy.hostname ?? "Application"} · {r.policy.minTaskPercent}%
              completion ·{" "}
              {r.policy.useGlobalStudy
                ? settings.globalStudyMinutes
                : r.policy.minStudyMinutes}{" "}
              study minutes · {r.policy.accessMinutes}-minute window
            </small>
            <p>
              <strong>
                {r.exemption ??
                  (!r.eligible
                    ? "Restricted"
                    : r.session
                      ? "Access until " +
                        new Date(r.session.expiresAt).toLocaleTimeString(
                          undefined,
                          {
                            timeZone: timezone,
                            hour: "2-digit",
                            minute: "2-digit",
                          },
                        )
                      : "Eligible for access")}
              </strong>
            </p>
            {r.reasons.length > 0 && (
              <ul>
                {r.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            )}
            <div className="actions">
              {(!r.session || !r.eligible) && (
                <button
                  disabled={busy}
                  onClick={() =>
                    change(
                      "/discipline/rules/" + r.id + "/access",
                      "POST",
                      {},
                      "",
                    )
                  }
                >
                  {r.eligible
                    ? "Start access window"
                    : "Check simulated access"}
                </button>
              )}
              {r.session && (
                <button
                  disabled={busy}
                  onClick={() =>
                    change(
                      "/discipline/sessions/" + r.session!.id + "/end",
                      "POST",
                      {},
                      "Access window ended.",
                    )
                  }
                >
                  End access window
                </button>
              )}
            </div>
          </article>
        ))}
      </Section>
      <Section title="Focus settings">
        <form
          className="plan-form"
          key={revision}
          onSubmit={(e) => {
            const f = fieldData(e);
            void change(
              "/discipline/settings",
              "PUT",
              {
                expectedRevision: revision,
                settings: {
                  mode: str(f, "mode"),
                  globalStudyMinutes: Number(f.get("minutes")),
                  educationalSites: str(f, "sites")
                    .split(/[\s,]+/)
                    .filter(Boolean),
                },
              },
              "Focus settings saved.",
            );
          }}
        >
          <div className="fields">
            <label>
              Discipline mode
              <select name="mode" defaultValue={settings.mode}>
                {focusModes.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
            <label>
              Shared daily study minimum (minutes)
              <input
                type="number"
                required
                min={0}
                max={1440}
                name="minutes"
                defaultValue={settings.globalStudyMinutes}
              />
            </label>
          </div>
          <p>
            Normal focus uses each restriction’s conditions. Strict also
            requires a local assessment score of {assessmentPassScore}%. Free
            time waives the distraction limit and keeps the work, study and
            learning requirements.
          </p>
          <label>
            Approved educational websites
            <textarea
              name="sites"
              defaultValue={settings.educationalSites.join("\n")}
              placeholder="learn.example.org"
            />
          </label>
          <small>
            Enter one exact hostname per line. These sites are always available
            in the simulation. Saving focus settings closes current windows.
          </small>
          <button className="primary" disabled={busy}>
            Save focus settings
          </button>
        </form>
      </Section>
      {feedback && <p role="status">{feedback}</p>}
      {error && <p role="alert">{error}</p>}
      <details className="panel plan-section">
        <summary>View restriction history</summary>
        <History timezone={timezone} />
      </details>
    </>
  );
}
