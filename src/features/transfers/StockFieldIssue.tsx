import { useRef, type CSSProperties } from "react";

export function StockFieldIssue({ id, field, message }: { id: string; field: string; message: string }) {
  const panel = useRef<HTMLSpanElement>(null);
  const pinned = useRef(false);
  const anchor = { "--stock-issue-anchor": `--${id.replace(/[^\w-]/g, "")}` } as CSSProperties;
  return <span className="stock-field-issue-anchor" style={anchor} onPointerLeave={event => {
    if (!pinned.current && !event.currentTarget.contains(document.activeElement)) panel.current?.hidePopover();
  }}>
    <button type="button" className="stock-field-issue" aria-label={`Show error for ${field}`}
      popoverTarget={id}
      onFocus={() => panel.current?.showPopover()}
      onPointerEnter={event => {
        if (event.pointerType === "mouse") panel.current?.showPopover();
      }}
      onBlur={() => {
        if (!pinned.current) panel.current?.hidePopover();
      }}
      onClick={event => {
        event.preventDefault();
        pinned.current = !pinned.current;
        if (pinned.current) panel.current?.showPopover();
        else panel.current?.hidePopover();
      }}>
      <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5">
        <circle cx="10" cy="10" r="8" />
        <path strokeLinecap="round" d="M10 6v5m0 3h.01" />
      </svg>
    </button>
    <span ref={panel} id={id} popover="auto" className="stock-field-message"
      onToggle={event => { if (event.newState === "closed") pinned.current = false; }}>
      {message}
    </span>
  </span>;
}
