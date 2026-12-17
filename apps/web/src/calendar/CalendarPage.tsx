import { useEffect, useRef, useState, type ReactNode } from "react";
import FullCalendar from "@fullcalendar/react";
import dayGrid from "@fullcalendar/daygrid";
import timeGrid from "@fullcalendar/timegrid";
import list from "@fullcalendar/list";
import interaction from "@fullcalendar/interaction";
import luxon from "@fullcalendar/luxon3";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Temporal } from "@js-temporal/polyfill";
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Plus,
  X,
} from "lucide-react";
import type { Account } from "../../../../packages/contracts/foundation";
import type { Planning } from "../../../../packages/contracts/planning";
import {
  isTrip,
  type CalendarFeed,
  type EventRow,
} from "../../../../packages/contracts/calendar";
import { request } from "../client";
import { today } from "../planning/shared";
import { EventForm, civil } from "./EventForm";
import { EventDetails, when, refreshCalendar, Conflicts } from "./EventDetails";
import "./calendar.css";
const views = [
  ["timeGridDay", "Day"],
  ["timeGridWeek", "Week"],
  ["dayGridMonth", "Month"],
  ["listWeek", "Agenda"],
] as const;
const colors: Record<string, string> = {
  Interview: "#61518b",
  Vacation: "#39787d",
  Travel: "#39787d",
  Camping: "#39787d",
  Deadline: "#925c35",
  Gym: "#477040",
  Family: "#906151",
};
function Dialog({
  children,
  title,
  close,
}: {
  children: ReactNode;
  title: string;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="cal-dialog"
      aria-labelledby="calendar-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <h2 id="calendar-dialog-title">{title}</h2>
        <button aria-label="Close event dialog" onClick={close}>
          <X size={19} />
        </button>
      </header>
      {children}
    </dialog>
  );
}
export function CalendarPage({
  account,
  life,
}: {
  account: Account;
  life: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const date = today(account.preferences.timezone),
    zone = account.preferences.timezone;
  const [range, setRange] = useState({
    from: date,
    until: Temporal.PlainDate.from(date)
      .add({ days: life ? 30 : 1 })
      .toString(),
  });
  const [view, setView] = useState("dayGridMonth"),
    [title, setTitle] = useState(""),
    [notice, setNotice] = useState("");
  const [editor, setEditor] = useState<{
    event?: EventRow;
    date: string;
    time?: string;
  } | null>(null);
  const fc = useRef<FullCalendar>(null),
    cache = useQueryClient();
  const selected = params.get("event");
  const q = useQuery({
    queryKey: ["calendar", range.from, range.until],
    queryFn: () =>
      request<CalendarFeed>(
        "/calendar?from=" + range.from + "&until=" + range.until,
      ),
  });
  const planning = useQuery({
    queryKey: ["planning"],
    queryFn: () => request<Planning>("/planning"),
  });
  const events = q.data?.events ?? [],
    alerts = q.data?.conflicts ?? [];
  function open(id: string) {
    setEditor(null);
    setParams({ event: id });
  }
  function close() {
    setEditor(null);
    setParams({});
  }
  function newEvent(date: string, time?: string) {
    setNotice("");
    setEditor({ date, time });
  }
  const eventList = (rows: EventRow[], empty: string) =>
    rows.length ? (
      <div className="life-events">
        {rows.map((e) => (
          <button key={e.id} onClick={() => open(e.id)}>
            <span
              className="cal-dot"
              style={{ background: colors[e.category] ?? "#40705a" }}
            />
            <span>
              <strong>{e.title}</strong>
              <small>
                {when(e, zone)} · {e.category}
                {e.location ? " · " + e.location : ""}
              </small>
            </span>
            <ChevronRight size={16} />
          </button>
        ))}
      </div>
    ) : (
      <p>
        {q.isPending ? "Loading…" : q.isError ? "Events unavailable." : empty}
      </p>
    );
  return (
    <div className="calendar-page">
      <div className="calendar-heading">
        <div className="page-heading">
          <h1>{life ? "Daily Life Manager" : "Calendar"}</h1>
          <p>
            {life
              ? "Upcoming commitments, travel preparation, and schedule conflicts."
              : zone + " · Internal calendar"}
          </p>
        </div>
        <button
          className="primary"
          onClick={() =>
            newEvent(
              life
                ? range.from
                : range.from <= date && date < range.until
                  ? date
                  : (fc.current
                      ?.getApi()
                      .getDate()
                      .toLocaleDateString("en-CA", { timeZone: zone }) ?? date),
            )
          }
        >
          <Plus size={16} />
          Add event
        </button>
      </div>
      <nav className="settings-nav" aria-label="Calendar sections">
        <Link aria-current={!life ? "page" : undefined} to="/calendar">
          Calendar
        </Link>
        <Link aria-current={life ? "page" : undefined} to="/daily-life">
          Daily Life Manager
        </Link>
      </nav>
      {notice && (
        <p role="status" className="plan-feedback">
          {notice}
        </p>
      )}
      {q.isError && (
        <p role="alert">
          {q.error.message} <button onClick={() => q.refetch()}>Retry</button>
        </p>
      )}
      {life ? (
        <>
          <div className="cal-period">
            <label>
              30-day overview from
              <input
                type="date"
                value={range.from}
                onChange={(e) => {
                  if (e.target.value)
                    setRange({
                      from: e.target.value,
                      until: Temporal.PlainDate.from(e.target.value)
                        .add({ days: 30 })
                        .toString(),
                    });
                }}
              />
            </label>
          </div>
          <div className="cal-life-grid">
            <section className="panel">
              <h2>
                <CalendarClock size={18} /> Commitments
              </h2>
              {eventList(events, "No events in these 30 days.")}
            </section>
            <section className="panel">
              <h2>
                <MapPin size={18} /> Trips & packing
              </h2>
              {eventList(
                events.filter((e) => isTrip(e.category)),
                "No trips in this period.",
              )}
            </section>
          </div>
          <section className="panel">
            <h2>Schedule review</h2>
            {alerts.length ? (
              alerts.map((c, i) => (
                <button
                  className="life-alert"
                  key={i}
                  onClick={() => open(c.eventId)}
                >
                  {events.find((e) => e.id === c.eventId)?.title} · {c.message}
                  <ChevronRight size={15} />
                </button>
              ))
            ) : (
              <p>
                {q.isPending
                  ? "Checking commitments…"
                  : q.isError
                    ? "Review unavailable."
                    : "No conflicts recorded in this period."}
              </p>
            )}
          </section>
        </>
      ) : (
        <section className="panel cal-surface">
          <div className="cal-toolbar">
            <div className="cal-dates">
              <button
                aria-label="Previous period"
                onClick={() => fc.current?.getApi().prev()}
              >
                <ChevronLeft size={17} />
              </button>
              <button onClick={() => fc.current?.getApi().today()}>
                Today
              </button>
              <button
                aria-label="Next period"
                onClick={() => fc.current?.getApi().next()}
              >
                <ChevronRight size={17} />
              </button>
            </div>
            <h2>{title}</h2>
            <div className="cal-views">
              {views.map(([v, label]) => (
                <button
                  key={v}
                  aria-pressed={view === v}
                  onClick={() => fc.current?.getApi().changeView(v)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <FullCalendar
            ref={fc}
            plugins={[dayGrid, timeGrid, list, interaction, luxon]}
            initialView="dayGridMonth"
            initialDate={date}
            firstDay={account.preferences.weekStart}
            timeZone={zone}
            headerToolbar={false}
            height="auto"
            nowIndicator
            dayMaxEvents={3}
            fixedWeekCount={false}
            displayEventEnd
            eventDisplay="block"
            datesSet={(v) => {
              setRange({
                from: v.startStr.slice(0, 10),
                until: v.endStr.slice(0, 10),
              });
              setTitle(v.view.title);
              setView(v.view.type);
            }}
            dateClick={(v) =>
              newEvent(
                v.dateStr.slice(0, 10),
                v.allDay ? undefined : v.dateStr.slice(11, 16),
              )
            }
            eventClick={(v) => {
              v.jsEvent.preventDefault();
              open(v.event.id);
            }}
            eventDidMount={(v) => {
              v.el.tabIndex = 0;
              v.el.onkeydown = (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  open(v.event.id);
                }
              };
            }}
            events={events.map((e) => ({
              id: e.id,
              title: e.title,
              start: e.allDay
                ? civil(e.startsAt, e.timezone).toPlainDate().toString()
                : e.startsAt,
              end: e.allDay
                ? civil(e.endsAt, e.timezone).toPlainDate().toString()
                : e.endsAt,
              allDay: e.allDay,
              color: colors[e.category] ?? "#40705a",
            }))}
            noEventsContent={
              q.isPending
                ? "Loading events…"
                : q.isError
                  ? "Events unavailable."
                  : "No events in this period."
            }
          />
        </section>
      )}
      {!life && alerts.length > 0 && (
        <section className="panel cal-review">
          <h2>Schedule conflicts</h2>
          {alerts.map((c, i) => (
            <button
              className="life-alert"
              key={i}
              onClick={() => open(c.eventId)}
            >
              {c.message}
              <ChevronRight size={15} />
            </button>
          ))}
        </section>
      )}
      {(editor || selected) && (
        <Dialog
          title={
            editor
              ? editor.event
                ? "Edit occurrence"
                : "New event"
              : "Event details"
          }
          close={close}
        >
          {editor ? (
            <EventForm
              key={editor.event?.id ?? "new"}
              event={editor.event}
              date={editor.date}
              time={editor.time}
              zone={zone}
              goals={planning.data?.goals ?? []}
              cancel={() => (selected ? setEditor(null) : close())}
              done={async (id, count) => {
                await refreshCalendar(cache);
                setNotice(
                  editor.event
                    ? "Occurrence updated."
                    : count === 1
                      ? "Event added."
                      : count + " occurrences added.",
                );
                open(id);
              }}
            />
          ) : (
            <EventDetails
              key={selected}
              id={selected!}
              zone={zone}
              planning={planning.data}
              edit={(event) => setEditor({ event, date })}
              close={close}
            />
          )}
        </Dialog>
      )}
    </div>
  );
}
