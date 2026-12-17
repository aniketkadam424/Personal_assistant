import { useState, type FormEvent } from "react";
import { Check, Clock3, MoonStar, SlidersHorizontal } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  preferences,
  type Account,
  type Preferences,
} from "../../../packages/contracts/foundation";
import { request } from "./client";
export const weekdays = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
export function Settings({ account }: { account: Account }) {
  const cache = useQueryClient();
  const { onboarded, ...saved } = account.preferences;
  const [form, setForm] = useState<Preferences>(saved);
  const [error, setError] = useState(""),
    [success, setSuccess] = useState(false),
    [busy, setBusy] = useState(false);
  function change<K extends keyof Preferences>(key: K, value: Preferences[K]) {
    setForm({ ...form, [key]: value });
    setError("");
    setSuccess(false);
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    setSuccess(false);
    setError("");
    const result = preferences.safeParse(form);
    if (!result.success) {
      setError(result.error.issues[0].message);
      return;
    }
    setBusy(true);
    try {
      await request("/preferences", "PUT", result.data);
      await Promise.all([
        cache.invalidateQueries({ queryKey: ["account"] }),
        cache.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      setSuccess(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="page-heading">
        <span className="overline">WORKSPACE</span>
        <h1>Settings</h1>
        <p>
          {onboarded
            ? "Manage your personal preferences and daily rhythm."
            : "Set your planning preferences to finish your workspace setup."}
        </p>
      </div>
      <form className="settings" onSubmit={save}>
        <section className="panel">
          <h2>
            <SlidersHorizontal />
            Workspace preferences
          </h2>
          <div className="fields">
            <label>
              Timezone
              <input
                required
                list="zones"
                value={form.timezone}
                onChange={(e) => change("timezone", e.target.value)}
              />
              <datalist id="zones">
                {Intl.supportedValuesOf("timeZone")
                  .concat("UTC")
                  .map((z) => (
                    <option key={z}>{z}</option>
                  ))}
              </datalist>
            </label>
            <label>
              Week starts on
              <select
                value={form.weekStart}
                onChange={(e) => change("weekStart", Number(e.target.value))}
              >
                {weekdays.map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Appearance
              <select
                value={form.theme}
                onChange={(e) =>
                  change("theme", e.target.value as Preferences["theme"])
                }
              >
                <option value="system">System default</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </label>
          </div>
        </section>
        <section className="panel">
          <h2>
            <Clock3 />
            Daily availability
          </h2>
          <p>The window available for flexible tasks each day.</p>
          <div className="fields">
            <label>
              Available from
              <input
                type="time"
                required
                value={form.availableFrom}
                onChange={(e) => change("availableFrom", e.target.value)}
              />
            </label>
            <label>
              Available until
              <input
                type="time"
                required
                value={form.availableTo}
                onChange={(e) => change("availableTo", e.target.value)}
              />
            </label>
          </div>
        </section>
        <section className="panel">
          <h2>
            <MoonStar />
            Sleep & rest
          </h2>
          <p>Reserve sleep and set your preferred break length.</p>
          <div className="fields">
            <label>
              Bedtime
              <input
                type="time"
                required
                value={form.sleepFrom}
                onChange={(e) => change("sleepFrom", e.target.value)}
              />
            </label>
            <label>
              Wake time
              <input
                type="time"
                required
                value={form.sleepTo}
                onChange={(e) => change("sleepTo", e.target.value)}
              />
            </label>
            <label>
              Break length (minutes)
              <input
                type="number"
                min={1}
                max={120}
                required
                value={form.breakMinutes || ""}
                onChange={(e) => change("breakMinutes", Number(e.target.value))}
              />
            </label>
          </div>
        </section>
        <div className="save">
          <button className="primary" disabled={busy}>
            {busy ? "Saving…" : "Save preferences"}
            <Check size={16} />
          </button>
          {success && <span role="status">Preferences saved.</span>}
          {error && <span role="alert">{error}</span>}
        </div>
      </form>
    </>
  );
}
