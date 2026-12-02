"use client";

import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { InlineError } from "@/src/components/ui/Primitives";
import { Register, ViewTabs } from "@/src/components/ui/Register";
import type { MonitoringView } from "@/src/domain/monitoring/contracts";
import "./monitoring.css";

const quantities = [
  ["Requested", "requested"], ["Remaining demand", "unassigned"], ["Suitability hold", "hold"], ["Saved awards", "awarded"],
  ["Purchasing in progress", "purchasing"], ["Source release pending", "releasePending"],
  ["Confirmed supply", "confirmed"],
  ["Accepted at site", "accepted"], ["Posted to inventory", "posted"],
] as const;

export function RequestLifecycle({ view, error, refresh }: {
  view: MonitoringView<"lifecycle"> | null; error: string; refresh: () => void;
}) {
  return <section className="panel monitoring-lifecycle" aria-labelledby="request-lifecycle-title">
    <h2 id="request-lifecycle-title">Material lifecycle</h2>
    {error && <><InlineError message={error}/><button className="button secondary" onClick={refresh}>Retry</button></>}
    {!view && !error && <p role="status">Checking material progress…</p>}
    {view && <>
      {view.items.length > 0 ? <>
        <p>{view.items.every(item => Number(item.unassigned) === 0)
          ? "All requested quantities have a sourcing allocation."
          : "Remaining demand excludes existing allocations and stock under suitability review."}</p>
        <Register embedded rows={view.items} unit="materials" scrollLabel="Material lifecycle table"
        tableClassName="monitoring-quantity-table"
        headers={<><th scope="col">Material / unit</th>{quantities.map(([title]) => <th key={title} scope="col">{title}</th>)}</>}
        renderRow={item => <tr key={item.id}><th scope="row">{item.material}<small>{item.unit}</small></th>
          {quantities.map(([, key]) => <td key={key}>{key === "unassigned" ? <strong>{item[key]}</strong> : item[key]}</td>)}</tr>} />
      </>
        : <p>Approved quantities appear here after Project Manager approval.</p>}
      {view.blockers.length > 0 && <ul className="monitoring-dependencies">{view.blockers.map(blocker => <li key={blocker}>{blocker}</li>)}</ul>}
      <LinkedLifecycleRecords key={view.target} view={view} />
    </>}
  </section>;
}

const recordGroups = ["Purchase orders", "Shipments"];
const recordsPerPage = 5;

function LinkedLifecycleRecords({ view }: { view: MonitoringView<"lifecycle"> }) {
  const id = useId();
  const [selected, setSelected] = useState(0);
  const counts = [view.purchasing.length, view.shipments.length];
  const both = counts.every(count => count > 0);
  const active = counts[selected] ? selected : counts.findIndex(count => count > 0);
  if (selected === 1 && !counts[1]) setSelected(0);
  if (active < 0) return null;

  return <div className="monitoring-linked-records">
    {both ? <ViewTabs id={id} label="Linked lifecycle records" labels={recordGroups} counts={counts} active={active} onChange={setSelected} />
      : <h3>{recordGroups[active]} <span className="monitoring-count">({counts[active]})</span></h3>}
    {counts[0] > 0 && <LifecycleRecordList id={id} tab={0} tabbed={both} active={active === 0} records={view.purchasing}
      render={po => <li key={po.href}>
        <div className="monitoring-record-heading">
          <Link className="text-link" href={po.href}>{po.ref}</Link>
          <span>{po.settled ? "Settled" : "Settlement pending"} · {po.cleared ? "Cleared for delivery" : "Delivery clearance pending"}</span>
        </div>
        {!po.cleared && po.blockers.map(blocker => <small key={blocker}>{blocker}</small>)}
      </li>} />}
    {counts[1] > 0 && <LifecycleRecordList id={id} tab={1} tabbed={both} active={active === 1} records={view.shipments}
      render={shipment => <li key={shipment.href}>
        <div className="monitoring-record-heading">
          <Link className="text-link" href={shipment.href}>{shipment.ref}</Link>
          <span>{shipment.warehouse ? "Warehouse" : "Site"} · {
            shipment.received ? "Receipt confirmed" : shipment.state === "scheduled" ? "Scheduled" : "Dispatched"
          }</span>
        </div>
        {shipment.forward && <small>Awaiting onward delivery</small>}
        {!shipment.warehouse && shipment.received && <small>{shipment.posted ? "Site stock posted" : "Site stock not posted"}</small>}
        {shipment.received && <small>{shipment.evidence === "approved" ? "Evidence approved"
          : shipment.evidence === "needs_evidence" ? "Evidence requested" : "Evidence pending"}</small>}
      </li>} />}
  </div>;
}

function LifecycleRecordList<T>({ id, tab, tabbed, active, records, render }: {
  id: string; tab: number; tabbed: boolean; active: boolean; records: T[]; render: (record: T) => ReactNode;
}) {
  const [savedPage, setPage] = useState(1);
  const lastPage = Math.ceil(records.length / recordsPerPage);
  const page = Math.min(savedPage, lastPage);
  if (page !== savedPage) setPage(page);
  const start = (page - 1) * recordsPerPage;
  return <div id={`${id}-panel-${tab}`} role={tabbed ? "tabpanel" : undefined} aria-labelledby={tabbed ? `${id}-tab-${tab}` : undefined} hidden={!active}>
    <ul className="monitoring-records" role="list">{records.slice(start, start + recordsPerPage).map(render)}</ul>
    {lastPage > 1 && <div className="monitoring-record-pagination">
      <span role="status">{start + 1}–{Math.min(start + recordsPerPage, records.length)} of {records.length}</span>
      <div className="register-page-controls">
        <button type="button" className="button secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
        <button type="button" className="button secondary" disabled={page === lastPage} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </div>}
  </div>;
}
