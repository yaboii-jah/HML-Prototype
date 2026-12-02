"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge, Field, InlineError } from "@/src/components/ui/Primitives";
import { RecordModal } from "@/src/components/ui/RecordModal";
import { useMonitoring } from "@/src/features/monitoring/useMonitoring";
import type { MonitoringView } from "@/src/domain/monitoring/contracts";
import { quantity } from "@/src/domain/purchasing/contracts";
import { exactQuantity } from "@/src/domain/purchasing/pricing";
import { add, compare, decimal, subtract, ZERO } from "@/src/domain/quotations/decimal";
import { rankStockCandidates } from "@/src/domain/stock-matching";
import type { TransferCommand, TransferSelection, TransferSourcing } from "@/src/domain/transfers/contracts";

type Submit = Omit<Extract<TransferCommand, { type: "submit" }>, "requestId">;
type Choice = TransferSelection & { key: number; sourceId: string };
type Sent = { sourceId: string; expectedDemand: string };
const positive = (value: string) => quantity(value) && /[1-9]/.test(value);
const total = (choices: Choice[]) => choices.reduce((sum, choice) => positive(choice.quantity) ? add(sum, decimal(choice.quantity)) : sum, ZERO);
const columns = [
  ["material", "Requested material"], ["requested", "Requested"], ["sourced", "Already sourced"],
  ["remaining", "Still to source"], ["source", "Stock at source project"], ["available", "Available"],
  ["quantity", "Transfer quantity"], ["match", "Match"],
];

export function StockSourcingPlanner({ sourcing, lifecycle, busy, uncertain, sent, error, send }: {
  sourcing: TransferSourcing; lifecycle: MonitoringView<"lifecycle"> | null; busy: boolean;
  uncertain: boolean; sent: Sent | null; error: string; send: (command: Submit) => Promise<void>;
}) {
  const filters = { target: sourcing.requestId };
  const monitoring = useMonitoring("lifecycle", filters, lifecycle, filters);
  const [source, setSource] = useState("");
  const [choices, setChoices] = useState<Choice[]>([]);
  const [serial, setSerial] = useState(0);
  const [search, setSearch] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [expected, setExpected] = useState(sourcing.demandVersion);
  const [reviewing, setReviewing] = useState(false);
  const [verified, setVerified] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [acknowledged, setAcknowledged] = useState(sent);
  if (sent && sent !== acknowledged) {
    setAcknowledged(sent);
    setChoices(current => current.filter(choice => choice.sourceId !== sent.sourceId));
    setReviewing(false);
    setAttempted(false);
  }
  if (uncertain && reviewing) setReviewing(false);

  const sourceNames = new Map(sourcing.candidates.map(stock => [stock.projectId, stock.project]));
  const sources = [...new Set([...sourceNames.keys(), ...choices.map(choice => choice.sourceId)])];
  const activeSource = source || sources[0] || "";
  const selected = choices.filter(choice => choice.sourceId === activeSource && choice.stockId);
  const elsewhere = choices.filter(choice => choice.sourceId !== activeSource && choice.stockId);
  const outdated = choices.filter(choice => !sourcing.items.some(item => item.id === choice.itemId));
  const stock = sourcing.candidates.filter(stock => stock.projectId === activeSource);
  const waitingForRefresh = sent?.expectedDemand === sourcing.demandVersion;
  const changed = choices.some(choice => choice.stockId) && expected !== sourcing.demandVersion;
  const disabled = busy || !sourcing.ready;

  function update(key: number, patch: Partial<TransferSelection>) {
    setChoices(current => current.map(choice => choice.key === key ? { ...choice, ...patch } : choice));
  }

  function invalid(choice: Choice) {
    const material = sourcing.items.find(item => item.id === choice.itemId);
    const candidate = stock.find(item => item.id === choice.stockId);
    if (!material || !candidate || !rankStockCandidates(material, [candidate]).length) return "Stock is no longer available for this material.";
    if (!positive(choice.quantity)) return "Enter a positive quantity.";
    if (compare(total(selected.filter(line => line.itemId === choice.itemId)), decimal(material.unassigned)) > 0) return "Selections exceed remaining demand.";
    if (compare(total(selected.filter(line => line.stockId === choice.stockId)), decimal(candidate.available)) > 0) return "Selections exceed available stock.";
    if (choice.match === "alternative" && choice.explanation.trim().length < 5) return "Explain why this stock meets the specification.";
    return "";
  }

  function review() {
    setAttempted(true);
    if (selected.some(invalid)) return;
    setVerified(false);
    setReviewing(true);
  }

  function submit() {
    if (disabled || changed || waitingForRefresh || !verified || !selected.length || selected.some(invalid)) return;
    void send({ type: "submit", mrfId: sourcing.requestId, sourceId: activeSource, expectedDemand: sourcing.demandVersion,
      reason: note, selections: selected.map(({ itemId, stockId, quantity, match, explanation }) => ({
        itemId, stockId, quantity, match, explanation, verified: match === "direct",
      })) });
  }

  return <div className="stock-sourcing live-stock-sourcing" aria-busy={busy}>
    <div className="panel-heading stock-sourcing-heading"><h2>Check site stock</h2>
      <Link className="button secondary" href={`/requests/${sourcing.requestId}/quotes`}>Supplier quotations</Link></div>
    {!sourcing.ready && <p role="status">Sourcing is paused until the approved material request archive is ready.</p>}
    {monitoring.error && <><InlineError message={monitoring.error} /><button type="button" className="button secondary" onClick={monitoring.refresh}>Retry quantities</button></>}
    <div className="stock-source-fields">
      <Field label="Source project"><select value={activeSource} disabled={disabled || !sources.length} onChange={event => {
        setSource(event.target.value);
        setAttempted(false);
      }}>
        {!sources.length && <option value="">No source projects with available stock</option>}
        {activeSource && !sources.includes(activeSource) && <option value={activeSource}>Previously selected project</option>}
        {sources.map(id => <option key={id} value={id}>{sourceNames.get(id) ?? "Previously selected project"}</option>)}
      </select></Field>
      <Field label="Transfer note (optional)"><input value={note} maxLength={2000} disabled={disabled} onChange={event => setNote(event.target.value)} /></Field>
    </div>
    {elsewhere.length > 0 && <p role="status" className="stock-other-projects">{elsewhere.length} unsent {elsewhere.length === 1 ? "selection" : "selections"} at other projects.</p>}
    {outdated.length > 0 && <div className="callout warn">
      <p>Some materials were removed from the request.</p>
      <button type="button" className="button secondary" disabled={disabled} onClick={() => setChoices(current => current.filter(choice => !outdated.includes(choice)))}>Clear outdated selections</button>
    </div>}
    {!sourcing.items.length && <p>No requested materials are available for sourcing.</p>}
    {sourcing.items.length > 0 && <div className="qa-bounded-table stock-table-scroll" role="region" aria-label="Site stock materials" tabIndex={0}>
      <table className="stock-sourcing-table"><colgroup>{columns.map(([key]) => <col className={`stock-col-${key}`} key={key} />)}</colgroup>
        <thead><tr>{columns.map(([key, title]) => <th scope="col" key={key}>{title}</th>)}</tr></thead>
        {sourcing.items.map(item => {
          const progress = monitoring.view?.items.find(line => line.id === item.id);
          const allocated = progress ? subtract(decimal(progress.requested), decimal(item.unassigned)) : ZERO;
          const rows: (Choice | undefined)[] = choices.filter(choice => choice.sourceId === activeSource && choice.itemId === item.id);
          if (!rows.length) rows.push(undefined);
          const searchKey = `${activeSource}/${item.id}`;
          const availableCandidates = rankStockCandidates(item, stock);
          return <tbody key={item.id}>{rows.map((choice, index) => {
            const candidate = availableCandidates.find(entry => entry.id === choice?.stockId);
            const candidates = rankStockCandidates(item, stock, search[searchKey]).filter(entry => entry.id === candidate?.id || !rows.some(line => line?.stockId === entry.id));
            if (candidate && !candidates.some(entry => entry.id === candidate.id)) candidates.unshift(candidate);
            const error = attempted && choice?.stockId ? invalid(choice) : "";
            const canChoose = !disabled && !!activeSource && (compare(decimal(item.unassigned)) > 0 || !!choice?.stockId)
              && (selected.length < 100 || !!choice?.stockId);
            return <tr key={index === 0 ? "initial" : choice?.key}>
              {index === 0 && <><th scope="rowgroup" rowSpan={rows.length}><strong className="stock-material-name">{item.name}</strong><span className="stock-unit">{item.unit}</span></th>
                <td rowSpan={rows.length}>{progress?.requested ?? "—"}</td>
                <td rowSpan={rows.length}>{progress && compare(allocated) >= 0 ? exactQuantity(allocated, 162) : "—"}</td>
                <td rowSpan={rows.length}><strong>{item.unassigned}</strong></td></>}
              <td><div className="stock-source-control">
                <input aria-label={`Search stock for ${item.name}`} placeholder="Search stock names" value={search[searchKey] ?? ""} disabled={!canChoose}
                  onChange={event => setSearch(current => ({ ...current, [searchKey]: event.target.value }))} />
                <select aria-label={`Stock for ${item.name}`} value={choice?.stockId ?? ""} disabled={!canChoose} onChange={event => {
                  const picked = candidates.find(entry => entry.id === event.target.value);
                  const patch: TransferSelection = { itemId: item.id, stockId: picked?.id ?? "", quantity: "", match: picked?.exact ? "direct" : "alternative", verified: false, explanation: "" };
                  if (choice) update(choice.key, patch);
                  else if (picked) {
                    setSource(activeSource);
                    if (!choices.some(line => line.stockId)) setExpected(sourcing.demandVersion);
                    setChoices(current => [...current, { ...patch, key: serial, sourceId: activeSource }]);
                    setSerial(serial + 1);
                  }
                }}>
                  <option value="">Choose stock</option>
                  {choice?.stockId && !candidate && <option value={choice.stockId}>Previously selected stock</option>}
                  {([["Exact descriptions", candidates.filter(stock => stock.exact)],
                    ["Similar descriptions", candidates.filter(stock => !stock.exact && stock.suggested)],
                    ["Other compatible stock", candidates.filter(stock => !stock.exact && !stock.suggested)]] as const).map(([label, group]) => (
                    group.length > 0 && <optgroup key={label} label={label}>
                      {group.map(entry => <option key={entry.id} value={entry.id}>{entry.name} ({entry.unit})</option>)}
                    </optgroup>))}
                </select>
                {compare(decimal(item.unassigned)) <= 0 && !choice?.stockId ? <small className="stock-cell-note">Demand already covered.</small>
                  : !candidates.length && !choice?.stockId && <small className="stock-cell-note">No compatible stock matches this selection.</small>}
                {index === rows.length - 1 && choice?.stockId && availableCandidates.some(entry => !rows.some(line => line?.stockId === entry.id)) &&
                  <button type="button" className="button secondary stock-row-button" disabled={!canChoose || selected.length >= 100} onClick={() => {
                    setChoices(current => [...current, { key: serial, sourceId: activeSource, itemId: item.id, stockId: "", quantity: "", match: "alternative", verified: false, explanation: "" }]);
                    setSerial(serial + 1);
                  }}>Add another selection</button>}
              </div></td>
              <td>{candidate ? `${candidate.available} ${candidate.unit}` : "—"}</td>
              <td>{choice?.stockId && <><div className="stock-quantity-line"><input aria-label={`Transfer quantity for ${item.name}`} inputMode="decimal" maxLength={80} value={choice.quantity}
                disabled={disabled} aria-invalid={!!error} onChange={event => update(choice.key, { quantity: event.target.value })} /></div>
                {error && <small className="field-error" role="alert">{error}</small>}</>}</td>
              <td>{choice && <div className="stock-match-control">
                {candidate?.exact && <Field label="Matching decision"><select value={choice.match} disabled={disabled} onChange={event => update(choice.key, { match: event.target.value === "direct" ? "direct" : "alternative" })}>
                  <option value="direct">Exact match</option><option value="alternative">Site review</option>
                </select></Field>}
                {choice.stockId && <Badge>{choice.match === "direct" ? "Source release" : "Suitability review"}</Badge>}
                {choice.stockId && choice.match === "alternative" && <Field label="Why this stock may meet the same specifications">
                  <textarea value={choice.explanation} maxLength={2000} disabled={disabled} onChange={event => update(choice.key, { explanation: event.target.value })} />
                </Field>}
                <button type="button" className="button secondary stock-row-button" disabled={disabled} onClick={() => setChoices(current => current.filter(line => line.key !== choice.key))}>Remove</button>
              </div>}</td>
            </tr>;
          })}</tbody>;
        })}
      </table>
    </div>}
    {changed && <p role="status">Demand changed. Review the latest quantities before sending.</p>}
    {selected.length === 100 && <p role="status">This send has reached the 100-selection limit.</p>}
    <div className="stock-footer">
      <p className="helper-note">Stock requests are sent to one project at a time.</p>
      {changed && <button type="button" className="button secondary" disabled={disabled || waitingForRefresh} onClick={() => { setExpected(sourcing.demandVersion); setReviewing(false); }}>Use current version</button>}
      <button type="button" className="button primary" disabled={disabled || changed || waitingForRefresh || !selected.length || selected.length > 100} onClick={review}>Review selections</button>
    </div>
    <RecordModal open={reviewing} title="Review stock selections" onClose={() => { if (!busy) setReviewing(false); }}>
      <h3>{sourceNames.get(activeSource) ?? "Source project"}</h3>
      <InlineError message={error} />
      {selected.map(choice => <div className="stock-review-choice" key={choice.key}>
        <strong>{choice.quantity} {stock.find(item => item.id === choice.stockId)?.unit} · {stock.find(item => item.id === choice.stockId)?.name}</strong>
        <p>For {sourcing.items.find(item => item.id === choice.itemId)?.name}</p>
        <Badge>{choice.match === "direct" ? "Source site · release approval" : "Requesting site · suitability review"}</Badge>
        {choice.match === "alternative" && <p>{choice.explanation}</p>}
      </div>)}
      <h3>Estimated remaining demand after this send</h3>
      <ul>{sourcing.items.filter(item => selected.some(choice => choice.itemId === item.id)).map(item => {
        const remaining = subtract(decimal(item.unassigned), total(selected.filter(choice => choice.itemId === item.id)));
        return <li key={item.id}>{item.name} · {compare(remaining) >= 0 ? exactQuantity(remaining, 162) : "—"} {item.unit}</li>;
      })}</ul>
      {note.trim() && <p>{note}</p>}
      {changed && <InlineError message="Demand changed. Close this review and check the latest quantities." />}
      {!changed && selected.some(invalid) && <InlineError message="Stock or quantities changed. Edit the selections before sending." />}
      <label className="stock-check stock-final-verification"><input type="checkbox" checked={verified} disabled={busy} onChange={event => setVerified(event.target.checked)} />
        <span>I checked the quantities and verified the specifications for every exact match.</span></label>
      <div className="button-row"><button type="button" className="button secondary" disabled={busy} onClick={() => setReviewing(false)}>Edit selections</button>
        <button type="button" className="button primary" disabled={disabled || changed || waitingForRefresh || !verified || !selected.length || selected.some(invalid)} onClick={submit}>{busy ? "Sending…" : "Send requests"}</button></div>
    </RecordModal>
  </div>;
}
