"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useFoundationRealtime } from "@/src/app-state/FoundationRealtime";
import { Badge, PageHeader } from "@/src/components/ui/Primitives";
import { RecordModalVisibility } from "@/src/components/ui/RecordModal";
import type { ProcurementStep } from "@/src/domain/purchasing/procurement";
import type { ProcurementView } from "@/src/domain/realtime/foundation";
import { QuotationDraftWorkspace } from "@/src/features/quotations/QuotationDraftWorkspace";
import { TransfersWorkspace } from "@/src/features/transfers/TransfersWorkspace";
import { PurchasingWorkspace } from "./PurchasingWorkspace";

const steps = [
  { id: "stock", title: "Check site stock" },
  { id: "review", title: "Upload & review" },
  { id: "compare", title: "Compare & award" },
  { id: "po", title: "PO preparation" },
] as const;

export function ProcurementWorkspace({ initial }: { initial: ProcurementView }) {
  const search = useSearchParams();
  const [quoteDirty, setQuoteDirty] = useState(false);
  const { view } = useFoundationRealtime();
  const data = view?.kind === "procurement" &&
    view.data.purchasing.quotations.request?.id === initial.purchasing.quotations.request?.id
    ? view.data : initial;
  const { purchasing, transfers, lifecycle } = data;
  const { quotations, records } = purchasing;
  const request = quotations.request;
  const canSourceStock = purchasing.role === "Procurement";
  const visibleSteps = canSourceStock ? steps : steps.filter(step => step.id !== "stock");
  const stage = visibleSteps.find(step => step.id === search.get("step"))?.id ?? visibleSteps[0].id;
  const quote = search.get("quote")?.toLowerCase() ?? null;
  const quotationMode = search.get("quotations") === "all" ? "all" : "focused";
  const po = search.get("po");
  const validPo = po && records.some(record => record.kind === "po" && record.id === po) ? po : undefined;

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("step") === "compare" && url.hash === "#po-preparation") {
      url.searchParams.set("step", "po");
      url.hash = "";
      window.history.replaceState(null, "", url);
    }
  }, []);

  function navigate(step: ProcurementStep, selection?: { key: "quote" | "po" | "quotations"; id: string | null }) {
    const url = new URL(window.location.href);
    url.searchParams.set("step", step);
    url.hash = "";
    if (selection) {
      if (selection.id) url.searchParams.set(selection.key, selection.id);
      else url.searchParams.delete(selection.key);
      if (selection.key === "quote") url.searchParams.delete("quotations");
    }
    if (url.href !== window.location.href) window.history.pushState(null, "", url);
  }

  function openQuoteFromComparison(id?: string) {
    const current = quote ?? quotations.quotes[0]?.id;
    if (id && id !== current && quoteDirty && !window.confirm("Discard unsaved changes to this quotation?")) return;
    if (id && id !== current) setQuoteDirty(false);
    navigate("review", id ? { key: "quote", id } : { key: "quotations", id: null });
  }

  if (!request) return <p role="status">This request is unavailable.</p>;
  const drafts = quotations.quotes.filter(quote => quote.state === "draft").length;
  const offers = quotations.quotes.filter(quote => quote.revision?.eligible).length;
  const summaries: Record<ProcurementStep, string> = {
    stock: "Stock transfer sourcing",
    review: `${drafts} draft · ${offers} eligible`,
    compare: `${offers} eligible · ${records.filter(record => record.kind === "award" && record.state === "active").length} saved awards`,
    po: `${records.filter(record => record.kind === "po").length} POs`,
  };
  const purchaseActive = stage === "compare" || stage === "po";

  return <div className="procurement-workspace">
    <Link href={`/requests/${request.id}`} className="back-link">{request.ref}</Link>
    <PageHeader title="Source requested materials" />
    <Badge value={request.procurementReady ? "Approved" : "Approval or archive pending"} />
    {!canSourceStock && <p>Read-only access</p>}
    {canSourceStock && !request.procurementReady && <p role="status" className="procurement-readiness">Sourcing changes are paused until the current MRF is approved and archived.</p>}
    <nav className="procurement-steps procurement-workspace-steps" aria-label="Procurement steps">
      {visibleSteps.map(({ id, title }, index) => <button key={id} type="button" className={id === stage ? "active" : ""}
        aria-current={id === stage ? "step" : undefined} onClick={() => navigate(id)}>
        <span>{String(index + 1).padStart(2, "0")}</span>
        <strong>{title}</strong><small>{summaries[id]}</small>
      </button>)}
    </nav>
    {canSourceStock && <section aria-label="Check site stock" data-procurement-panel="stock" hidden={stage !== "stock"}>
      <RecordModalVisibility.Provider value={stage === "stock"}>
        {transfers?.sourcing ? <TransfersWorkspace initial={transfers} sourcingPage lifecycle={lifecycle} embedded />
          : <p role="status">Stock sourcing is unavailable for this request.</p>}
        <button className="button primary" onClick={() => navigate("review")}>Continue to quotation review</button>
      </RecordModalVisibility.Provider>
    </section>}
    <section aria-label="Upload and review" data-procurement-panel="review" hidden={stage !== "review"}>
      <RecordModalVisibility.Provider value={stage === "review"}>
        <QuotationDraftWorkspace initial={quotations} workspace={{
          quoteId: quote,
          mode: quotationMode,
          setMode: mode => navigate("review", { key: "quotations", id: mode === "all" ? "all" : null }),
          openQuote: id => navigate("review", { key: "quote", id }),
          onDirtyChange: setQuoteDirty,
        }} />
      </RecordModalVisibility.Provider>
    </section>
    <section aria-label={stage === "po" ? "PO preparation" : "Compare and award"} data-procurement-panel={stage === "po" ? "po" : "compare"} hidden={!purchaseActive}>
      <RecordModalVisibility.Provider value={purchaseActive}>
        <PurchasingWorkspace initial={purchasing} poId={validPo} workspace={{
          stage: stage === "po" ? "po" : "compare",
          openPo: id => navigate("po", { key: "po", id }),
          closePo: () => navigate("po", { key: "po", id: null }),
          openQuote: openQuoteFromComparison,
          openStock: () => navigate("stock"),
        }} />
      </RecordModalVisibility.Provider>
    </section>
  </div>;
}
