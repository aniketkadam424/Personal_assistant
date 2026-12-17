import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Bell } from "lucide-react";
import type { Reminder } from "../../../../packages/contracts/calendar";
import { request } from "../client";
export function ReminderBanner() {
  const [error, setError] = useState("");
  const q = useQuery({
    queryKey: ["reminders"],
    queryFn: () => request<Reminder[]>("/reminders"),
    refetchInterval: 30000,
    refetchIntervalInBackground: true,
  });
  if (!q.data?.length) return null;
  const r = q.data[0];
  return (
    <aside className="notice" aria-label="Calendar reminders">
      <Bell size={16} />
      <span>
        Calendar reminder ·{" "}
        <Link to={"/calendar?event=" + r.id}>{r.title}</Link>{" "}
        {q.data.length > 1 ? " · " + q.data.length + " due" : ""}
      </span>
      <button
        className="text-btn"
        onClick={async () => {
          try {
            await request("/events/" + r.id + "/dismiss", "POST", {});
            setError("");
            await q.refetch();
          } catch (e) {
            setError(e instanceof Error ? e.message : "Dismiss failed.");
          }
        }}
      >
        Dismiss
      </button>
      {error && <span role="alert">{error}</span>}
    </aside>
  );
}
