import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  defaultAiSettings,
  type AiStatus,
  type Planning,
} from "../../../../packages/contracts/planning";
import { Section, fieldData, Button, type Commands } from "./shared";
import { request } from "../client";
export function AiSettings({ data, c }: { data: Planning; c: Commands }) {
  const p = data.profile ?? defaultAiSettings;
  const [enabled, setEnabled] = useState(p.aiEnabled),
    [sharing, setSharing] = useState(p.chatSharing);
  const cache = useQueryClient();
  const status = useQuery({
    queryKey: ["ollama-status"],
    queryFn: () => request<AiStatus>("/assistant/status"),
    refetchOnMount: "always",
  });
  return (
    <>
      <Section title="Ollama connection">
        <p>Local API · {status.data?.address ?? "http://127.0.0.1:11434"}</p>
        <p>Selected model · {p.aiModel}</p>
        <p role="status">
          {status.isFetching
            ? "Checking the local runtime…"
            : (status.data?.message ?? status.error?.message)}
        </p>
        {status.data?.busy && <p>The model is processing a request.</p>}
        <button
          className="text-btn"
          disabled={status.isFetching}
          onClick={async () => {
            await status.refetch();
            await cache.invalidateQueries({ queryKey: ["planning"] });
          }}
        >
          Test connection
        </button>
        {!status.data?.available && (
          <div>
            <p>
              Install Ollama for macOS and start it locally. Run the pull
              command once to install the selected model.
            </p>
            <pre>
              OLLAMA_NO_CLOUD=1 OLLAMA_NUM_PARALLEL=1 OLLAMA_MAX_LOADED_MODELS=1
              ollama serve
            </pre>
            <pre>ollama pull {p.aiModel}</pre>
          </div>
        )}
        {status.data?.memory && (
          <p>
            Semantic memory ·{" "}
            {status.data.memory.available
              ? status.data.memory.indexed +
                " of " +
                status.data.memory.total +
                " records indexed"
              : "pgvector unavailable; using structured record search"}
          </p>
        )}
        {status.data?.available &&
          status.data.memory?.available &&
          status.data.memory.indexed < status.data.memory.total && (
            <button
              disabled={c.pending}
              onClick={async () => {
                await c.save(
                  "/assistant/memory-index",
                  {},
                  "Memory index updated.",
                );
                await status.refetch();
              }}
            >
              Index next records
            </button>
          )}
      </Section>
      <form
        className="plan-form"
        onSubmit={async (e) => {
          const f = fieldData(e);
          const ok = await c.save(
            "/assistant/settings",
            {
              aiEnabled: enabled,
              chatSharing: enabled && sharing,
              retentionDays: Number(f.get("retention")),
              aiModel: f.get("model"),
              temperature: Number(f.get("temperature")),
              contextWindow: Number(f.get("context")),
            },
            "AI settings saved.",
            "PUT",
          );
          if (ok) await status.refetch();
        }}
      >
        <Section title="Local model">
          <div className="fields">
            <label>
              Model
              <select name="model" defaultValue={p.aiModel}>
                {[
                  ...new Set([
                    p.aiModel,
                    "qwen3:1.7b",
                    ...(status.data?.models ?? []),
                  ]),
                ].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <label>
              Context window (tokens)
              <input
                type="number"
                min={2048}
                max={4096}
                defaultValue={p.contextWindow}
                name="context"
                required
              />
            </label>
            <label>
              Temperature
              <input
                type="number"
                min={0}
                max={1}
                step={0.05}
                defaultValue={p.temperature}
                name="temperature"
                required
              />
            </label>
          </div>
        </Section>
        <Section title="Personal context">
          <label className="tick">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => {
                setEnabled(e.target.checked);
                if (!e.target.checked) setSharing(false);
              }}
            />
            Enable local AI
          </label>
          <label className="tick">
            <input
              type="checkbox"
              checked={sharing}
              disabled={!enabled}
              onChange={(e) => setSharing(e.target.checked)}
            />
            Use personal memory in AI requests
          </label>
          <p>
            Roadmap and preparation requests use their selected goal or event.
            Personal memory also gives the local model relevant conversation
            turns, goals, tasks, schedules, calendar notes, assessment results,
            activity records and decisions. Dayframe stores your history in
            PostgreSQL on this Mac.
          </p>
          <label>
            Proposal retention (days)
            <input
              type="number"
              min={1}
              max={365}
              defaultValue={p.retentionDays}
              name="retention"
              required
            />
          </label>
        </Section>
        <div className="actions">
          <Button pending={c.pending}>Save AI settings</Button>
          <Link to="/assistant">Back to AI Assistant</Link>
        </div>
      </form>
    </>
  );
}
