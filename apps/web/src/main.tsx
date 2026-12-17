import { lazy, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  Link,
  NavLink,
  Navigate,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import {
  ChevronRight,
  CircleUserRound,
  LockKeyhole,
  LogOut,
  Menu,
  PanelLeftClose,
  ArrowLeft,
} from "lucide-react";
import type { Account } from "../../../packages/contracts/foundation";
import { ApiError, cache, request } from "./client";
import { Auth, Brand } from "./Auth";
import { Dashboard } from "./Dashboard";
const PlanningPage = lazy(() =>
  import("./planning/PlanningPage").then((m) => ({ default: m.PlanningPage })),
);
import { Settings } from "./Settings";
import { ReminderBanner } from "./calendar/ReminderBanner";
const CalendarPage = lazy(() =>
  import("./calendar/CalendarPage").then((m) => ({ default: m.CalendarPage })),
);
import { modules } from "./navigation";
import "./style.css";

function Shell({ account }: { account: Account }) {
  const { pathname, search } = useLocation();
  const section = new URLSearchParams(search).get("section");
  const [open, setOpen] = useState(false),
    [error, setError] = useState("");
  const current = modules.find((m) => m.path === pathname);
  const navigate = useNavigate();
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const theme = account.preferences.theme;
    const sync = () =>
      (document.documentElement.dataset.theme =
        theme === "system" ? (media.matches ? "dark" : "light") : theme);
    sync();
    media.addEventListener("change", sync);
    return () => {
      media.removeEventListener("change", sync);
      delete document.documentElement.dataset.theme;
    };
  }, [account.preferences.theme]);
  useEffect(() => {
    setOpen(false);
    window.scrollTo(0, 0);
    document.title = (current?.label ?? "Workspace") + " · Dayframe";
  }, [pathname, current]);
  useEffect(() => {
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, []);
  async function signOut() {
    try {
      await request("/auth/logout", "POST", {});
      cache.setQueryData(["account"], null);
      for (const key of [
        "calendar",
        "event",
        "reminders",
        "assistant-chat",
        "personal-records",
        "memory-events",
        "performance-period",
        "eligibility",
        "ollama-status",
      ])
        cache.removeQueries({ queryKey: [key] });
      cache.removeQueries({ queryKey: ["dashboard"] });
      cache.removeQueries({ queryKey: ["planning"] });
      cache.removeQueries({ queryKey: ["goal-history"] });
      navigate("/login", { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sign out failed.");
    }
  }
  if (["/setup", "/login"].includes(pathname))
    return (
      <Navigate
        to={account.preferences.onboarded ? "/" : "/settings"}
        replace
      />
    );
  return (
    <div className="shell">
      <a href="#content" className="skip">
        Skip to content
      </a>
      {open && (
        <button
          className="scrim"
          aria-label="Close navigation"
          onClick={() => setOpen(false)}
        />
      )}
      <aside className={"sidebar " + (open ? "open" : "")} id="navigation">
        <div className="brand-row">
          <Link to="/">
            <Brand />
          </Link>
          <button
            className="mobile"
            aria-label="Close navigation"
            onClick={() => setOpen(false)}
          >
            <PanelLeftClose />
          </button>
        </div>
        <nav aria-label="Main navigation">
          {[...new Set(modules.map((m) => m.group))].map((group) => (
            <div className="nav-group" key={group}>
              <h2>{group}</h2>
              {modules
                .filter((m) => m.group === group)
                .map(({ path, label, icon: I, phase }) => (
                  <NavLink key={path} end to={path} title={label}>
                    <I size={16} />
                    {label}
                  </NavLink>
                ))}
            </div>
          ))}
        </nav>
        <div className="owner">
          <span className="avatar">
            {account.displayName.slice(0, 1).toUpperCase()}
          </span>
          <div>
            <strong>{account.displayName}</strong>
            <small>Workspace owner</small>
          </div>
          <button onClick={signOut} aria-label="Sign out">
            <LogOut size={16} />
          </button>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <button
            className="mobile"
            aria-label="Open navigation"
            aria-controls="navigation"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <Menu size={21} />
          </button>
          <span>Workspace</span>
          <ChevronRight size={14} />
          <strong>{current?.label ?? "Page"}</strong>
          <span className="private">
            <LockKeyhole size={13} />
            Private workspace
          </span>
        </header>
        <main id="content" tabIndex={-1} className="content">
          <ReminderBanner />
          {error && <p role="alert">{error}</p>}
          {pathname === "/" ? (
            <Dashboard account={account} />
          ) : pathname === "/settings" ? (
            <>
              <nav className="settings-nav" aria-label="Settings sections">
                {[
                  ["", "Preferences"],
                  ["goal-configuration", "Goal Configuration"],
                  ["goal-history", "Goal History"],
                  ["ai", "AI Configuration"],
                  ["personal-data", "Personal data"],
                ].map(([v, label]) => (
                  <Link
                    aria-current={(section ?? "") === v ? "page" : undefined}
                    key={v}
                    to={"/settings" + (v ? "?section=" + v : "")}
                  >
                    {label}
                  </Link>
                ))}
              </nav>
              {section === "personal-data" ||
              section === "ai" ||
              section === "goal-configuration" ||
              section === "goal-history" ? (
                <Suspense fallback={<p>Loading goals…</p>}>
                  <PlanningPage
                    key={section}
                    account={account}
                    path={section}
                    title={
                      section === "personal-data"
                        ? "Personal data"
                        : section === "ai"
                          ? "AI Configuration"
                          : section === "goal-history"
                            ? "Goal History"
                            : "Goal Configuration"
                    }
                  />
                </Suspense>
              ) : (
                <Settings account={account} />
              )}
            </>
          ) : current?.phase === 3 ? (
            <Suspense fallback={<p>Loading calendar…</p>}>
              <CalendarPage
                key={pathname}
                account={account}
                life={pathname === "/daily-life"}
              />
            </Suspense>
          ) : current &&
            (current.phase === 2 ||
              [
                "/assessments",
                "/discipline",
                "/mistakes",
                "/time",
                "/analytics",
                "/reports",
              ].includes(pathname)) ? (
            <Suspense fallback={<p role="status">Loading planner…</p>}>
              <PlanningPage
                key={pathname === "/assistant" ? pathname + search : pathname}
                path={
                  pathname === "/assistant" && section === "memory"
                    ? "memory"
                    : pathname
                }
                title={
                  pathname === "/assistant" && section === "memory"
                    ? "Personal memory"
                    : current.label
                }
                account={account}
              />
            </Suspense>
          ) : (
            <div className="module-info">
              <span className="icon-box mint">
                {current ? <current.icon /> : <CircleUserRound />}
              </span>
              <h1>{current?.label ?? "Page not found"}</h1>
              <p>
                {current
                  ? "Scheduled for Phase " +
                    current.phase +
                    " of your workspace."
                  : "This address does not match a workspace page."}
              </p>
              <Link to="/" className="text-btn">
                <ArrowLeft size={16} /> Back to dashboard
              </Link>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
function App() {
  const navigate = useNavigate();
  const status = useQuery({
    queryKey: ["status"],
    queryFn: () => request<{ needsSetup: boolean }>("/auth/status"),
  });
  const account = useQuery({
    queryKey: ["account"],
    enabled: status.data?.needsSetup === false,
    queryFn: async () => {
      try {
        return await request<Account>("/auth/me");
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
  });
  if (status.isError || account.isError)
    return (
      <main className="loading">
        <Brand />
        <h2>Workspace unavailable</h2>
        <p>Check that the local server is running.</p>
        <button
          className="primary"
          onClick={() => {
            void status.refetch();
            if (status.data?.needsSetup === false) void account.refetch();
          }}
        >
          Retry
        </button>
      </main>
    );
  if (status.isPending || (!status.data.needsSetup && account.isPending))
    return (
      <main className="loading" role="status">
        <Brand />
        <p>Loading your workspace…</p>
      </main>
    );
  if (!account.data || status.data.needsSetup)
    return (
      <Auth
        setup={status.data.needsSetup}
        done={async () => {
          navigate(status.data.needsSetup ? "/settings" : "/", {
            replace: true,
          });
          await cache.invalidateQueries({ queryKey: ["status"] });
          await cache.fetchQuery({
            queryKey: ["account"],
            queryFn: () => request<Account>("/auth/me"),
            staleTime: 0,
          });
        }}
      />
    );
  return <Shell account={account.data} />;
}
createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <QueryClientProvider client={cache}>
      <App />
    </QueryClientProvider>
  </BrowserRouter>,
);
