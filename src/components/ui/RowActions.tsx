"use client";
import { useId, useRef, type ReactNode } from "react";

export function RowActions({ children, compact = false }: { children: ReactNode; compact?: boolean }) {
  const id = useId(), menu = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  return <><button ref={trigger} className={compact?"button secondary trip-menu-trigger":"button secondary"} aria-label={compact?"More actions":undefined} type="button" popoverTarget={id} onClick={() => requestAnimationFrame(() => {
    const panel = menu.current, button = trigger.current;
    if (!panel || !button || !panel.matches(":popover-open")) return;
    const anchor = button.getBoundingClientRect(), rect = panel.getBoundingClientRect();
    panel.style.left = `${Math.max(8, Math.min(innerWidth - rect.width - 8, anchor.right - rect.width))}px`;
    panel.style.top = `${Math.max(8, Math.min(innerHeight - rect.height - 8, compact && innerHeight-anchor.bottom < rect.height+12 && anchor.top >= rect.height+12 ? anchor.top-rect.height-4 : anchor.bottom+4))}px`;
  })}>{compact?"?":"More actions"}</button><div ref={menu} id={id} popover="auto" className={compact?"row-action-menu trip-action-menu":"row-action-menu"} onClick={event => { if (event.target instanceof Element && event.target.closest("button,a")) menu.current?.hidePopover(); }}>{children}</div></>;
}
