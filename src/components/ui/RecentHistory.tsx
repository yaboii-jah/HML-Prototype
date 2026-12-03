import type { ReactNode } from "react";
import { MrfDisclosureChevron } from "@/src/features/requests/MrfDisclosureChevron";

const recentLimit = 3;

export function RecentHistory<Event>({ events, date, children }: {
  events: readonly Event[];
  date: (event: Event) => string;
  children: (events: Event[]) => ReactNode;
}) {
  const ordered = events.toSorted((a, b) => Date.parse(date(b)) - Date.parse(date(a)));
  const earlier = ordered.slice(recentLimit);
  return <>
    {children(ordered.slice(0, recentLimit))}
    {earlier.length > 0 && <details className="earlier-record-history">
      <summary><MrfDisclosureChevron />Show earlier events ({earlier.length})</summary>
      {children(earlier)}
    </details>}
  </>;
}
