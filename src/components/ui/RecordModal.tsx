"use client";

import { createContext, useContext, useEffect, useId, useRef, type ReactNode } from "react";
import { CloseButton } from "./CloseButton";

export const RecordModalVisibility = createContext(true);

export function RecordModal({ open: requestedOpen, title, onClose, children, tabs, footer, closeDisabled, returnFocus, initialFocus, titleAside, iconOnlyClose }: { open: boolean; title: string; onClose: () => void; children: ReactNode; tabs?: ReactNode; footer?: ReactNode; closeDisabled?: boolean; returnFocus?: () => HTMLElement | null; initialFocus?: string; titleAside?: ReactNode; iconOnlyClose?: boolean }) {
  const visible = useContext(RecordModalVisibility);
  const open = visible && requestedOpen;
  const id = useId(), ref = useRef<HTMLDialogElement>(null), invoker = useRef<HTMLElement | null>(null), focusScope = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose), returnRef = useRef(returnFocus), openRef = useRef(open);
  useEffect(() => { closeRef.current = onClose; returnRef.current = returnFocus; openRef.current = open; });
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      invoker.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      focusScope.current = invoker.current?.closest<HTMLElement>(".register, .panel, section") || null;
      dialog.showModal();
      const field = initialFocus ? dialog.querySelector<HTMLElement>(initialFocus) : null;
      (field ?? dialog.querySelector<HTMLButtonElement>(".record-modal-close"))?.focus();
    }
    else if (!open && dialog.open) {
      dialog.close();
      const target = returnRef.current?.() || invoker.current;
      const fallback = focusScope.current?.querySelector<HTMLElement>('input[type="search"], input[aria-label^="Search"], [data-material-details-trigger]:not(:disabled), button:not(:disabled), [tabindex="0"]');
      const destination = target?.isConnected && target.checkVisibility() ? target : fallback;
      if (destination?.isConnected && destination.checkVisibility()) destination.focus({ preventScroll: true });
    }
  }, [open, initialFocus]);
  return <dialog ref={ref} className="record-dialog" aria-labelledby={`${id}-title`}
    onCancel={event => { event.preventDefault(); closeRef.current(); }}
    onClose={event => { if (openRef.current && !event.currentTarget.open) closeRef.current(); }}>
    <header className="record-dialog-heading">{titleAside ? <div className="record-dialog-title-group"><h2 id={`${id}-title`}>{title}</h2>{titleAside}</div> : <h2 id={`${id}-title`}>{title}</h2>}<CloseButton iconOnly={iconOnlyClose} className="record-modal-close" onClick={onClose} disabled={closeDisabled}/></header>
    {tabs}<div className="record-dialog-body">{children}</div>{footer}
  </dialog>;
}
