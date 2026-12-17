import type {Slot} from "../../../../packages/contracts/planning";
export function SlotList({ slots, zone }: { slots: Slot[]; zone: string }) {
  const fmt = new Intl.DateTimeFormat(undefined, {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
  });
  return (
    <ol className="slot-list">
      {slots.map((s) => (
        <li key={s.id}>
          <time>
            {s.date} · {fmt.format(new Date(s.start))} –{" "}
            {fmt.format(new Date(s.end))}
          </time>
          <strong>{s.title}</strong>
          <small>
            {s.minutes} min{s.fixed ? " · Fixed commitment" : ""}
          </small>
        </li>
      ))}
    </ol>
  );
}
