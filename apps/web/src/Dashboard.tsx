import { useQuery } from "@tanstack/react-query";
import { SlotList } from "./planning/SlotList";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  CalendarDays,
  Clock3,
  MoonStar,
  Coffee,
  ListChecks,
  Flag,
  Timer,
  Activity,
  CalendarClock,
  SlidersHorizontal,
} from "lucide-react";
import type {
  Account,
  Dashboard as DashboardData,
} from "../../../packages/contracts/foundation";
import { request } from "./client";

function formatClock(v: string) {
  const [h, m] = v.split(":").map(Number);
  return (
    (h % 12 || 12) +
    (m ? ":" + String(m).padStart(2, "0") : "") +
    (h < 12 ? " am" : " pm")
  );
}
export function Dashboard({ account }: { account: Account }) {
  const p = account.preferences;
  const now = new Date();
  const date = now.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: p.timezone,
  });
  const q = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => request<DashboardData>("/dashboard"),
  });
  const rhythm = [
    {
      icon: Clock3,
      label: "Available hours",
      value: formatClock(p.availableFrom) + " – " + formatClock(p.availableTo),
      style: "mint",
    },
    {
      icon: MoonStar,
      label: "Sleep window",
      value: formatClock(p.sleepFrom) + " – " + formatClock(p.sleepTo),
      style: "lilac",
    },
    {
      icon: Coffee,
      label: "Preferred break",
      value: p.breakMinutes + " minutes",
      style: "sand",
    },
  ];
  return (
    <>
      <div className="date-label">
        <span />
        {date}
      </div>
      <div className="page-heading">
        <h1>Welcome, {account.displayName.split(" ")[0]}.</h1>
        <p>Your plan, progress, and daily rhythm at a glance.</p>
      </div>
      <section className="hero">
        <div className="hero-content">
          <span className="hero-label">
            <CalendarDays size={14} /> DAILY OVERVIEW
          </span>
          <h2>Your day at a glance</h2>
          <p>
            {p.onboarded
              ? "Your daily preferences are ready for planning."
              : "Start by setting your available hours and rest windows."}
          </p>
          <Link to="/settings" className="hero-link">
            {p.onboarded ? "Review preferences" : "Set up preferences"}
            <ArrowUpRight size={16} />
          </Link>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="orb" />
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
      </section>
      <div className="section-heading">
        <h2>Workspace overview</h2>
      </div>
      <div className="metrics">
        {[
          {
            icon: ListChecks,
            name: "Daily tasks",
            value: !q.data
              ? "—"
              : q.data.slots.length
                ? q.data.slots.length + " assigned"
                : "No tasks assigned",
            cls: "mint",
          },
          {
            icon: Timer,
            name: "Study time",
            value: "No sessions recorded",
            cls: "sand",
          },
          {
            icon: Flag,
            name: "Goal progress",
            value: !q.data
              ? "—"
              : q.data.goalCount
                ? q.data.completedGoals +
                  " of " +
                  q.data.goalCount +
                  " achieved"
                : "No goals recorded",
            cls: "lilac",
          },
        ].map(({ icon: I, name, value, cls }) => (
          <div className="metric" key={name}>
            <span className={"icon-box " + cls}>
              <I size={18} />
            </span>
            <div>
              <span>{name}</span>
              <strong>{value}</strong>
            </div>
          </div>
        ))}
      </div>
      <div className="columns">
        <section className="panel">
          <div className="panel-head">
            <div>
              <span className="overline">PREFERENCES</span>
              <h2>Daily rhythm</h2>
            </div>
            <Link
              className="icon-link"
              aria-label="Edit daily rhythm"
              to="/settings"
            >
              <SlidersHorizontal size={17} />
            </Link>
          </div>
          {rhythm.map(({ icon: I, label, value, style }) => (
            <div key={label} className="rhythm">
              <span className={"icon-box " + style}>
                <I size={17} />
              </span>
              <span>{label}</span>
              <strong>{value}</strong>
            </div>
          ))}
        </section>
        <section className="panel">
          <div className="panel-head">
            <div>
              <span className="overline">PLANNER</span>
              <h2>Today’s plan</h2>
            </div>
            <CalendarDays size={19} />
          </div>
          {q.data?.slots.length ? (
            <SlotList slots={q.data.slots} zone={p.timezone} />
          ) : (
            <div className="empty-plan">
              <span className="empty-icon">
                <CalendarClock />
              </span>
              <strong>
                {q.isPending
                  ? "Loading plan…"
                  : q.isError
                    ? "Plan unavailable"
                    : "No plan scheduled"}
              </strong>
              <Link to="/daily-planner" className="text-btn">
                Open Daily Planner
              </Link>
            </div>
          )}
        </section>
      </div>
      <section className="panel activity">
        <div className="panel-head">
          <h2>Upcoming events</h2>
          <Link className="text-btn" to="/calendar">
            Open calendar
          </Link>
        </div>
        {q.data?.upcomingEvents.length ? (
          q.data.upcomingEvents.map((e) => (
            <Link className="event" key={e.id} to={"/calendar?event=" + e.id}>
              <span className="event-dot" />
              {e.title}
              <time>
                {new Date(e.startsAt).toLocaleString(undefined, {
                  month: "short",
                  day: "numeric",
                  ...(e.allDay ? {} : { hour: "numeric", minute: "2-digit" }),
                  timeZone: e.allDay ? e.timezone : p.timezone,
                })}
              </time>
            </Link>
          ))
        ) : (
          <p>
            {q.isPending
              ? "Loading events…"
              : q.isError
                ? "Events unavailable."
                : "No upcoming events."}
          </p>
        )}
      </section>
      <section className="panel activity">
        <div className="panel-head">
          <div>
            <span className="overline">WORKSPACE HISTORY</span>
            <h2>Recent activity</h2>
          </div>
          <Activity size={18} />
        </div>
        {q.isPending ? (
          <p role="status">Loading activity…</p>
        ) : q.isError ? (
          <div role="alert">
            Activity could not load.{" "}
            <button className="text-btn" onClick={() => q.refetch()}>
              Retry
            </button>
          </div>
        ) : q.data.recent.length ? (
          q.data.recent.map((a) => (
            <div className="event" key={a.id}>
              <span className="event-dot" />
              {a.action}
              <time dateTime={a.createdAt}>
                {new Date(a.createdAt).toLocaleString(undefined, {
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                  timeZone: p.timezone,
                })}
              </time>
            </div>
          ))
        ) : (
          <p>No activity recorded.</p>
        )}
      </section>
      <details className="panel">
        <summary>More dashboard summaries</summary>
        <div className="summary-grid">
          {[
            "Pending tasks",
            "Performance trends",
            "Recent mistakes",
            "AI recommendations",
          ].map((label) => (
            <div key={label}>
              <strong>{label}</strong>
              <p>
                {label === "Pending tasks"
                  ? q.data
                    ? q.data.pending + " open"
                    : "—"
                  : "No recorded data."}
              </p>
            </div>
          ))}
        </div>
      </details>
    </>
  );
}
