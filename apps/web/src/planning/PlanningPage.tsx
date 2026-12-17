import { moduleKinds, PersonalMemory } from "./PersonalMemory";
import { PersonalData, PerformancePeriod } from "./MemoryTools";
import { useQuery } from "@tanstack/react-query";
import type { Account } from "../../../../packages/contracts/foundation";
import type { Planning } from "../../../../packages/contracts/planning";
import { request } from "../client";
import { Tasks } from "./Work";
import { Goals } from "./Goals";
import { GoalHistory } from "./GoalHistory";
import { Plans } from "./Plans";
import { AiSettings } from "./AiSettings";
import { Assistant } from "./Assistant";
import { today, useCommands } from "./shared";
export function PlanningPage({
  path,
  title,
  account,
}: {
  path: string;
  title: string;
  account: Account;
}) {
  const q = useQuery({
    queryKey: ["planning"],
    queryFn: () => request<Planning>("/planning"),
  });
  const c = useCommands();
  if (q.isPending) return <p role="status">Loading planning workspace…</p>;
  if (q.isError)
    return (
      <div role="alert">
        {q.error.message} <button onClick={() => q.refetch()}>Retry</button>
      </div>
    );
  const props = { data: q.data, c, date: today(account.preferences.timezone) };
  return (
    <div className="planning">
      <div className="page-heading">
        <h1>{title}</h1>
      </div>
      {c.error && (
        <p role="alert" className="plan-feedback">
          {c.error}
        </p>
      )}
      {c.notice && (
        <p role="status" className="plan-feedback">
          {c.notice}
        </p>
      )}
      {path === "personal-data" ? (
        <PersonalData />
      ) : path === "memory" || path in moduleKinds ? (
        <PersonalMemory path={path} data={props.data} date={props.date} />
      ) : ["/analytics", "/reports"].includes(path) ? (
        <PerformancePeriod date={props.date} />
      ) : path === "ai" ? (
        <AiSettings {...props} />
      ) : path === "goal-configuration" ? (
        <Goals {...props} configuration />
      ) : path === "goal-history" ? (
        <GoalHistory data={props.data} c={c} />
      ) : path === "/goals" ? (
        <Goals {...props} />
      ) : path === "/tasks" ? (
        <Tasks {...props} />
      ) : path === "/assistant" ? (
        <Assistant {...props} timezone={account.preferences.timezone} />
      ) : (
        <Plans {...props} account={account} daily={path === "/daily-planner"} />
      )}
    </div>
  );
}
