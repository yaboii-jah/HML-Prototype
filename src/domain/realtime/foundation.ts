import { parseSessionContext, isAuthRole, UUID_PATTERN, type WorkspaceSession } from "../auth/session.ts";
import { parseDirectory, object, type AccountDirectory } from "../accounts/accounts.ts";
import { parseProject, parseProjectHistory, type ProjectSummary, type ProjectDetail, type ProjectHistory } from "../projects/projects.ts";
import { parseRequestView, type RequestView } from "../requests/drafts.ts";
import { parseSupplierView, type SupplierView } from "../suppliers/suppliers.ts";
import { parsePurchasingView, type PurchasingView, type PurchasingRecord } from "../purchasing/contracts.ts";

export type DirectoryView = { role: WorkspaceSession["activeRole"]; projects: ProjectSummary[]; history: ProjectHistory[] };
export type DetailView = { role: WorkspaceSession["activeRole"]; project: ProjectDetail | null; history: ProjectHistory[] };
export type AccountsView = AccountDirectory & { actorId: string; emailEnabled: boolean };
import { parseQuotationsView, type QuotationsView } from "../quotations/drafts.ts";

import { parsePaymentsView, type PaymentsView } from "../payments/payments.ts";
import { parseDeliveriesView, type DeliveriesView } from '../deliveries/contracts.ts';
import { parseTransferView, type TransferView } from '../transfers/contracts.ts';
import { parseInventoryView, type InventoryView } from '../inventory/contracts.ts';
import { parseMonitoringView, type MonitoringView } from '../monitoring/contracts.ts';

export type ProcurementView = {
  purchasing: PurchasingView;
  transfers: TransferView | null;
  lifecycle: MonitoringView<"lifecycle"> | null;
};

export type FoundationView =
  | { kind: "procurement"; data: ProcurementView }
  | { kind:'inventory'; data:InventoryView }
  | { kind: 'transfers'; data: TransferView }
  | { kind: 'deliveries'; data: DeliveriesView }
  | { kind: "payments"; data: PaymentsView }
  | { kind: "purchasing"; data: PurchasingView }
  | { kind: "purchaseOrders"; data: { records: PurchasingRecord[] } }
  | { kind: "quotations"; data: QuotationsView }
  | { kind: "suppliers"; data: SupplierView }
  | { kind: "requests"; data: RequestView }
  | { kind: "projects"; data: DirectoryView }
  | { kind: "project"; data: DetailView }
  | { kind: "accounts"; data: AccountsView };
export type RealtimeSession = { session: WorkspaceSession; sessionId: string; topic: string; accessToken: string; expiresAt: number };

export function parseWorkspaceSession(value: unknown): WorkspaceSession | null {
  const raw = object(value), context = parseSessionContext(value);
  return context && raw && isAuthRole(raw.activeRole) && context.roles.includes(raw.activeRole)
    ? { ...context, activeRole: raw.activeRole } : null;
}
export function parseRealtimeSession(value: unknown): RealtimeSession | null {
  const raw = object(value), session = parseWorkspaceSession(raw?.session);
  if (!raw || !session || typeof raw.sessionId !== "string" || !UUID_PATTERN.test(raw.sessionId)
    || raw.topic !== `foundation:${session.userId}:${session.revision}:${raw.sessionId}`
    || typeof raw.accessToken !== "string" || !raw.accessToken
    || typeof raw.expiresAt !== "number" || !Number.isFinite(raw.expiresAt)) return null;
  return { session, sessionId: raw.sessionId, topic: raw.topic, accessToken: raw.accessToken, expiresAt: raw.expiresAt };
}
export function parseFoundationView(value: unknown): FoundationView | null {
  const raw = object(value), data = object(raw?.data);
  if (!raw || !data) return null;
  if (raw.kind === "procurement") {
    const purchasing = parsePurchasingView(data.purchasing);
    const transfers = parseTransferView(data.transfers);
    const lifecycle = parseMonitoringView("lifecycle", data.lifecycle);
    if (!purchasing?.quotations.request || purchasing.role === "Site Personnel"
        || (purchasing.role !== "Procurement" && (transfers || lifecycle))
        || (data.transfers !== null && !transfers) || (data.lifecycle !== null && !lifecycle)
        || (transfers?.sourcing && transfers.sourcing.requestId !== purchasing.quotations.request.id)) return null;
    return { kind: "procurement", data: { purchasing, transfers, lifecycle } };
  }
  if (raw.kind==='inventory') {
    const parsed=parseInventoryView(data);
    return parsed ? { kind:'inventory',data:parsed } : null;
  }
  if (raw.kind === 'transfers') {
    const parsed = parseTransferView(data);
    return parsed ? { kind:'transfers',data:parsed } : null;
  }
  if (raw.kind === 'deliveries') {
    const parsed = parseDeliveriesView(data);
    return parsed ? { kind:'deliveries', data:parsed } : null;
  }
  if (raw.kind === "payments") {
    const parsed = parsePaymentsView(data);
    return parsed ? { kind: "payments", data: parsed } : null;
  }
  if (raw.kind === "purchasing") {
    const parsed = parsePurchasingView(data);
    return parsed ? { kind: "purchasing", data: parsed } : null;
  }
  if (raw.kind === "purchaseOrders") {
    const parsed = parsePurchasingView({ ...data, version: "0", demandVersion: "0", quotations: { role: data.role, request: null, suppliers: [], quotes: [], history: [] }, reports: [], claims: [], history: [] });
    return parsed ? { kind: "purchaseOrders", data: { records: parsed.records } } : null;
  }
  if (raw.kind === "quotations") {
    const parsed = parseQuotationsView(data);
    return parsed ? { kind: "quotations", data: parsed } : null;
  }
  if (raw.kind === "suppliers") {
    const parsed = parseSupplierView(data);
    return parsed ? { kind: "suppliers", data: parsed } : null;
  }
  if (raw.kind === "requests") {
    const parsed = parseRequestView(data);
    return parsed ? { kind: "requests", data: parsed } : null;
  }
  if (raw.kind === "accounts") {
    const directory = parseDirectory(data);
    return directory && typeof data.actorId === "string" && UUID_PATTERN.test(data.actorId) && typeof data.emailEnabled === "boolean"
      ? { kind: "accounts", data: { ...directory, actorId: data.actorId, emailEnabled: data.emailEnabled } } : null;
  }
  if (!isAuthRole(data.role)) return null;
  const financial = data.role !== "Site Personnel";
  const history = parseProjectHistory(data.history, financial);
  if (!history) return null;
  if (raw.kind === "projects" && Array.isArray(data.projects)) {
    const projects = data.projects.map(p => parseProject(p, financial));
    return projects.every(p => p !== null)
      ? { kind: "projects", data: { role: data.role, projects, history } } : null;
  }
  if (raw.kind === "project") {
    const project = data.project === null ? null : parseProject(data.project, financial, true, data.role);
    return data.project === null || project
      ? { kind: "project", data: { role: data.role, project, history } } : null;
  }
  return null;
}
export function foundationViewQuery(pathname: string): string | null {
  const procurement = /^\/requests\/([^/]+)\/procurement$/.exec(pathname);
  if (procurement && UUID_PATTERN.test(procurement[1])) return `view=procurement&mrfId=${procurement[1]}`;
  if (pathname==='/inventory') return 'view=inventory&mode=stock';
  if (pathname==='/inventory/usage/new') return 'view=inventory&mode=new';
  const usage=/^\/inventory\/usage\/([^/]+)$/.exec(pathname);
  if (usage&&UUID_PATTERN.test(usage[1])) return `view=inventory&mode=entry&target=${usage[1]}`;
  const material=/^\/inventory\/([^/]+)\/([^/]+)$/.exec(pathname);
  if (material&&UUID_PATTERN.test(material[1])&&UUID_PATTERN.test(material[2])) {
    return `view=inventory&mode=material&projectId=${material[1]}&target=${material[2]}`;
  }
  if (pathname === '/stock-transfers') return 'view=transfers';
  const transfer = /^\/stock-transfers\/([^/]+)$/.exec(pathname);
  if (transfer && UUID_PATTERN.test(transfer[1])) return `view=transfers&transferId=${transfer[1]}`;
  if (/^\/deliveries(?:\/[^/]+)?$/.test(pathname)) return 'view=deliveries';
  if (pathname === "/finance") return "view=payments";
  const payment = /^\/finance\/([^/]+)$/.exec(pathname);
  if (payment && UUID_PATTERN.test(payment[1])) return `view=payments&poId=${payment[1]}`;
  if (pathname === "/purchase-orders" || pathname === "/accounting") return "view=purchaseOrders";
  const po = /^\/(?:purchase-orders|accounting)\/([^/]+)(?:\/edit)?$/.exec(pathname);
  if (po && UUID_PATTERN.test(po[1])) return `view=purchasing&poId=${po[1]}`;
  if (pathname === "/suppliers") return "view=suppliers";
  const supplier = /^\/suppliers\/([^/]+)$/.exec(pathname);
  if (supplier && UUID_PATTERN.test(supplier[1])) return `view=suppliers&supplierId=${supplier[1]}`;
  if (pathname === "/requests" || pathname === "/requests/new") return "view=requests";
  const request = /^\/requests\/([^/]+)(?:\/edit)?$/.exec(pathname);
  if (request && UUID_PATTERN.test(request[1])) return `view=requests&requestId=${request[1]}`;
  if (pathname === "/projects") return "view=projects";
  if (pathname === "/admin") return "view=accounts";
  const match = /^\/projects\/([^/]+)$/.exec(pathname);
  return match && UUID_PATTERN.test(match[1]) ? `view=project&projectId=${match[1]}` : null;
}
