"use client";
import Link from "next/link";
import { useState } from "react";
import { useFoundationRealtime } from "@/src/app-state/FoundationRealtime";
import { PageHeader, Badge, Field } from "@/src/components/ui/Primitives";
import { Register } from "@/src/components/ui/Register";
import type { PurchasingRecord } from "@/src/domain/purchasing/contracts";
import { PO_STATUSES } from "@/src/domain/purchasing/accounting";
import { formatPhp } from "@/src/domain/projects/projects";
export function PoDirectory({
  initial,
  accounting = false,
}: {
  initial: PurchasingRecord[];
  accounting?: boolean;
}) {
  const live = useFoundationRealtime(),
    [search, setSearch] = useState(""),
    [state, setState] = useState(accounting ? "waiting" : "active");
  const records =
    live.view?.kind === "purchaseOrders" ? live.view.data.records : initial;
  const statusOf = (record: PurchasingRecord) => {
    if (record.review?.status === "rejected") return "rejected";
    if (record.state === "cancelled") return "cancelled";
    return record.review?.status || "draft";
  };
  const shown = records.filter((record) => {
    const status = statusOf(record);
    const matchesState = state === "all" || (state === "payment" ? !!record.settlement && !record.settlement.settled : state === "clearance" ? !!record.settlement && !record.settlement.cleared : state === "waiting"
      ? ["submitted", "held"].includes(status)
      : !accounting && (state === "active" || state === "cancelled") ? record.state === state : status === state);
    const text = `${record.ref} ${record.body.fields.vendorName} ${record.body.reason}`;
    return matchesState && text.toLowerCase().includes(search.toLowerCase());
  });
  if (!accounting) return <>
    <PageHeader title="Purchase orders" />
    <Register
      rows={shown}
      unit="purchase orders"
      resetKey={`${state}:${search}`}
      scrollLabel="Purchase order register"
      empty={records.length ? "No purchase orders match this search and status." : "Create a PO draft from a saved supplier award on an approved material request."}
      filters={<>
        <Field label="Search POs"><input type="search" value={search} onChange={event => setSearch(event.target.value)} /></Field>
        <Field label="Status">
          <select value={state} onChange={event => setState(event.target.value)}>
            <option value="active">Active</option>
            <option value="all">All statuses</option>
            {PO_STATUSES.map(status => <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}
            <option value="cancelled">Cancelled</option>
          </select>
        </Field>
      </>}
      headers={<><th>PO</th><th>Printed vendor</th><th>Status</th><th>Preparation</th><th>Supplier sending</th><th className="numeric">Outstanding</th><th>Delivery clearance</th></>}
      renderRow={po => <tr key={po.id}>
        <td><Link className="table-primary" href={`/purchase-orders/${po.id}`}>{po.ref}</Link></td>
        <td>{po.body.fields.vendorName || "Not recorded"}</td>
        <td><Badge value={statusOf(po)} /></td>
        <td>{po.review?.status === "approved" ? "Accounting approval retained" : po.checked ? "Confirmed" : "Needs review"}
          {!!po.blockers.length && <small>{po.blockers.join(" · ")}</small>}
        </td>
        <td>{po.issuance?.status === "issued" ? "Issued" : po.issuance?.status === "prepared" ? "Prepared to send" : "Not issued"}</td>
        <td className="numeric">{po.settlement ? formatPhp(po.settlement.outstanding) : "Not issued"}</td>
        <td>{po.settlement ? po.settlement.cleared ? "Cleared" : "Not cleared" : "Not issued"}</td>
      </tr>}
    />
  </>;
  return (
    <>
      <PageHeader
        title="Accounting"
        description="Review purchase orders, verify payments and manage delivery clearance."
      />
      <div className="toolbar">
        <label>
          Search POs
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label>
          Status
          <select value={state} onChange={(e) => setState(e.target.value)}>
                <option value="waiting">Waiting for Accounting</option>
                <option value="payment">Outstanding / settlement checks</option>
                <option value="clearance">Delivery not cleared</option>
                {[...PO_STATUSES, "cancelled"].map((status) => (
                  <option key={status} value={status}>{status}</option>
                ))}
            <option value="all">All</option>
          </select>
        </label>
      </div>
      <div className="table-frame">
        <table>
          <thead>
            <tr>
              <th>PO</th>
              <th>Printed vendor</th>
              <th>Status</th>
              <th>Preparation</th>
              <th>Supplier sending</th>
              <th className="numeric">Outstanding</th>
              <th>Delivery clearance</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td>
                  <Link
                    className="table-primary"
                    href={`/accounting/${r.id}`}
                  >
                    {r.ref}
                  </Link>
                </td>
                <td>{r.body.fields.vendorName || "Not recorded"}</td>
                <td>
                  <Badge value={statusOf(r)} />
                </td>
                <td>
                  {r.review?.status === "approved" ? "Accounting approval retained" : r.checked ? "Confirmed" : "Needs review"}
                  {r.blockers.length > 0 && (
                    <small>{r.blockers.join("; ")}</small>
                  )}
                </td>
                <td>{r.issuance?.status === "issued" ? "Issued" : r.issuance?.status === "prepared" ? "Prepared to send" : "Not issued"}</td>
                <td className="numeric">{r.settlement ? formatPhp(r.settlement.outstanding) : "Not issued"}</td>
                <td>{r.settlement ? r.settlement.cleared ? "Cleared" : "Not cleared" : "Not issued"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && (
          <p className="empty">
            No purchase orders match this view. Submitted and Held POs appear here for Accounting review.
          </p>
        )}
      </div>
    </>
  );
}
