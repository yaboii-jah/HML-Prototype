import type { ReactNode } from "react";

const eventTime = new Intl.DateTimeFormat("en-PH", {
  dateStyle: "medium", timeStyle: "medium", timeZone: "Asia/Manila",
});

export function MrfTimelineEntry({ title, date, actor, children }: {
  title: string; date: string; actor: string; children?: ReactNode;
}) {
  return <li>
    <div className="mrf-review-event">
      <strong>{title}</strong>
      <time dateTime={date}>{eventTime.format(new Date(date))} PHT</time>
    </div>
    <p className="mrf-review-actor">{actor}</p>
    {children}
  </li>;
}
