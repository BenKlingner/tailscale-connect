import type { AccessState, RelayCheck, RelayProbe, TailscaleDevice } from "../shared/contract";

export interface ListenAddress {
  host: string;
  port: number;
}

export type ListenMode = "forward" | "direct" | "unsupported";

interface RawNode {
  ID?: unknown;
  HostName?: unknown;
  DNSName?: unknown;
  OS?: unknown;
  Online?: unknown;
  TailscaleIPs?: unknown;
}

export interface RawStatus {
  BackendState?: unknown;
  Self?: RawNode;
  Peer?: Record<string, RawNode> | null;
}

interface RawServeConfig {
  TCP?: Record<string, RawTcpHandler> | null;
  Foreground?: Record<string, { TCP?: Record<string, RawTcpHandler> | null }> | null;
}

interface RawTcpHandler {
  TCPForward?: unknown;
}

export function parseListen(listen: string): ListenAddress | null {
  const value = listen.trim();
  const match = /^(?:\[([^\]]+)\]|([^:/\s]+)):(\d{1,5})$/.exec(value);
  if (!match) return null;
  const port = Number(match[3]);
  if (port < 1 || port > 65535) return null;
  return { host: match[1] ?? match[2] ?? "", port };
}

function isLoopback(host: string): boolean {
  return host === "localhost" || host === "::1" || /^127\./.test(host);
}

export function listenMode(host: string, tailscaleIps: readonly string[]): ListenMode {
  if (isLoopback(host)) return "forward";
  if (host === "0.0.0.0" || host === "::" || tailscaleIps.includes(host)) return "direct";
  return "unsupported";
}

export function forwardTarget({ host, port }: ListenAddress): string {
  if (host === "localhost") return `127.0.0.1:${port}`;
  return host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function ips(node: RawNode): string[] {
  return Array.isArray(node.TailscaleIPs)
    ? node.TailscaleIPs.filter((ip): ip is string => typeof ip === "string")
    : [];
}

export function ipv4Of(node: RawNode | undefined): string | null {
  return node ? (ips(node).find((ip) => ip.includes(".")) ?? null) : null;
}

export function allIps(node: RawNode | undefined): string[] {
  return node ? ips(node) : [];
}

export function nodeName(node: RawNode): string {
  const dns = text(node.DNSName).split(".")[0];
  return dns || text(node.HostName) || "Unknown device";
}

export function summarizeDevices(status: RawStatus): TailscaleDevice[] {
  return Object.entries(status.Peer ?? {})
    .map(([key, node]) => {
      const os = text(node.OS);
      return {
        id: text(node.ID) || key,
        name: nodeName(node),
        os,
        ip: ipv4Of(node),
        online: node.Online === true,
        mobile: /^(android|ios)$/i.test(os),
      };
    })
    .sort(
      (a, b) =>
        Number(b.mobile) - Number(a.mobile) ||
        Number(b.online) - Number(a.online) ||
        a.name.localeCompare(b.name),
    );
}

export function readAccess(serve: RawServeConfig, port: number, target: string): AccessState {
  const key = String(port);
  const foreground = Object.values(serve.Foreground ?? {}).some((entry) => entry.TCP?.[key]);
  const handler = serve.TCP?.[key];
  if (foreground) return "conflict";
  if (!handler) return "off";
  return handler.TCPForward === target ? "on" : "conflict";
}

export function serveOnArgs(port: number, target: string): string[] {
  return ["serve", "--bg", "--yes", "--tcp", String(port), `tcp://${target}`];
}

export function serveOffArgs(port: number): string[] {
  return ["serve", "--yes", `--tcp=${port}`, "off"];
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? null)
    : Math.round(((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2);
}

export function relayVerdict(relay: RelayProbe, baseline: RelayProbe): RelayCheck["verdict"] {
  if (relay.medianMs === null) return "down";
  const allowedMs = Math.max(800, (baseline.medianMs ?? 200) * 4);
  return relay.failures === 0 && relay.medianMs <= allowedMs ? "healthy" : "degraded";
}
