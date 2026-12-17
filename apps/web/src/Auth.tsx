import { useState, type FormEvent } from "react";
import {
  ArrowRight,
  LockKeyhole,
  Eye,
  EyeOff,
  ShieldCheck,
} from "lucide-react";
import { request } from "./client";

export function Brand() {
  return (
    <span className="brand">
      <img src="/mark.svg" alt="" />
      Dayframe
    </span>
  );
}
const setupKey =
  window.location.pathname === "/setup" ? window.location.hash.slice(1) : "";
if (setupKey) history.replaceState(null, "", location.pathname);

export function Auth({
  setup,
  done,
}: {
  setup: boolean;
  done: () => Promise<void>;
}) {
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const values = Object.fromEntries(new FormData(e.currentTarget));
    try {
      await request(
        setup ? "/auth/setup" : "/auth/login",
        "POST",
        setup
          ? {
              ...values,
              token: setupKey,
              timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            }
          : values,
      );
      await done();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please retry.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="entry">
      <aside className="entry-art">
        <Brand />
        <div className="day-art" aria-hidden="true">
          <div className="sun" />
          <div className="hill h1" />
          <div className="hill h2" />
          <div className="hill h3" />
        </div>
        <div className="entry-caption">
          <span className="overline">PERSONAL WORKSPACE</span>
          <h1>
            Your day,
            <br />
            <em>in focus.</em>
          </h1>
        </div>
      </aside>
      <section className="entry-form">
        <div className="auth-icon">
          <LockKeyhole />
        </div>
        <h2>{setup ? "Set up your workspace" : "Welcome back"}</h2>
        <p>
          {setup
            ? "Create the owner account for this private installation."
            : "Sign in to your personal workspace."}
        </p>
        {setup && !setupKey ? (
          <div className="notice">
            <ShieldCheck />
            <span>
              Open the private owner setup link printed by{" "}
              <code>npm run dev</code> in your terminal.
            </span>
          </div>
        ) : (
          <form onSubmit={submit}>
            {setup && (
              <label>
                Your name
                <input
                  autoComplete="given-name"
                  name="displayName"
                  required
                  maxLength={60}
                />
              </label>
            )}
            <label>
              Email address
              <input
                name="email"
                type="email"
                autoComplete="username"
                required
                maxLength={254}
              />
            </label>
            <label>
              Password
              <span className="password">
                <input
                  name="password"
                  type={show ? "text" : "password"}
                  required
                  minLength={setup ? 12 : 1}
                  maxLength={128}
                  autoComplete={setup ? "new-password" : "current-password"}
                />
                <button
                  type="button"
                  aria-label={show ? "Hide password" : "Show password"}
                  onClick={() => setShow(!show)}
                >
                  {show ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </span>
            </label>
            {setup && <small>Use at least 12 characters.</small>}
            {error && <p role="alert">{error}</p>}
            <button className="primary" disabled={busy}>
              {busy ? "Please wait…" : setup ? "Create workspace" : "Sign in"}
              <ArrowRight size={16} />
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
