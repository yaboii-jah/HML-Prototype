"use client";

import { createContext, use, useId, type FormEvent, type ReactNode, type SetStateAction } from "react";
import { RecordModal } from "@/src/components/ui/RecordModal";

export type EvidenceQueue = {
  receiptId:string;
  files:File[];
  change?:{ replacesId?:string; resumeId?:string };
  kind:'signed'|'supporting';
};

export const TransferActionFeedback = createContext<{
  saving:boolean;
  uncertain:boolean;
  message:string;
  recover:()=>void;
  tripView:{ id:string; tab:number; opener?:string } | null;
  setTripView:(view:{ id:string; tab:number; opener?:string } | null)=>void;
  queues:Record<string,EvidenceQueue|null>;
  setQueue:(id:string,update:SetStateAction<EvidenceQueue|null>)=>void;
}>({
  saving: false,
  uncertain: false,
  message: "",
  recover: () => {},
  tripView: null,
  setTripView: () => {},
  queues: {},
  setQueue: () => {},
});

export function TransferActionModal({ open, title, submitLabel, disabled, submitted, onClose, onSubmit, actions, children, warning = false }: {
  open: boolean;
  title: string;
  submitLabel: string;
  disabled: boolean;
  submitted: boolean;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  actions?: ReactNode;
  children: ReactNode;
  warning?: boolean;
}) {
  const formId = useId();
  const { saving, uncertain, message, recover } = use(TransferActionFeedback);
  return <RecordModal iconOnlyClose open={open} title={title} closeDisabled={saving}
    onClose={() => { if (!saving) onClose(); }}
    footer={<div className="transfer-dialog-footer">
      {submitted && message && <p className="transfer-form-feedback" role="status">{message}</p>}
      <div className="transfer-dialog-actions">
        <button type="button" className="button secondary" disabled={saving} onClick={onClose}>Cancel</button>
        {submitted && uncertain
          ? <button type="button" className="button primary" disabled={saving} onClick={recover}>Check saved outcome</button>
          : <><span className="transfer-dialog-extra">{actions}</span>
            <button type="submit" form={formId} className={`button ${warning?'danger':'primary'}`} disabled={disabled || saving}>{submitLabel}</button></>}
      </div>
    </div>}>
    <form id={formId} className="transfer-dialog-form" onSubmit={onSubmit}>{children}</form>
  </RecordModal>;
}
