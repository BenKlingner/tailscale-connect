import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { request } from "node:https";
import { homedir } from "node:os";
import { join } from "node:path";
import type { RelayCheck, RelayProbe, TailscaleStatus } from "../shared/contract";
import {
  allIps,
  forwardTarget,
  ipv4Of,
  listenMode,
  median,
  nodeName,
  parseListen,
  readAccess,
  relayVerdict,
  serveOffArgs,
  serveOnArgs,
  summarizeDevices,
  type RawStatus,
} from "./logic";

const COMMAND_TIMEOUT_MS = 12_000;
const PROBE_TIMEOUT_MS = 4_000;
const PROBE_SAMPLES = 4;
const DEFAULT_LISTEN = "127.0.0.1:6767";
const CLI_CANDIDATES = [
  "tailscale",
  "/usr/bin/tailscale",
  "/usr/local/bin/tailscale",
  "/opt/homebrew/bin/tailscale",
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
];
const PERMISSION_FIX = "sudo tailscale set --operator=$USER";

class CliMissingError extends Error {}

interface CliFailure extends Error {
  code?: string | number | null;
  stderr?: string;
  stdout?: string;
}

function runFile(file: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      [...args],
      { timeout: COMMAND_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024, encoding: "utf8" },
      (error, stdout, stderr) => {
        if (error) {
          reject(Object.assign(error as CliFailure, { stdout, stderr }));
        } else {
          resolve(stdout);
        }
      },
    );
  });
}

async function runCli(args: readonly string[]): Promise<string> {
  for (const candidate of CLI_CANDIDATES) {
    try {
      return await runFile(candidate, args);
    } catch (error) {
      if ((error as CliFailure).code !== "ENOENT") throw error;
    }
  }
  throw new CliMissingError("Tailscale is not installed on this computer.");
}

function failureText(error: unknown): string {
  const failure = error as CliFailure;
  const detail = `${failure.stderr ?? ""}\n${failure.stdout ?? ""}`.trim();
  return (detail || failure.message || "Tailscale command failed.").slice(0, 400);
}

function isPermissionFailure(text: string): boolean {
  return /access denied|permission denied|--operator|use 'sudo|must be root/i.test(text);
}

function friendlyFailure(error: unknown): string {
  const text = failureText(error);
  if (isPermissionFailure(text)) {
    return `Tailscale needs permission for this account. Run: ${PERMISSION_FIX}`;
  }
  const signIn = /https:\/\/login\.tailscale\.com\/\S+/.exec(text);
  if (signIn) return `Tailscale Serve needs approval first: ${signIn[0]}`;
  if ((error as { killed?: boolean }).killed) return "Tailscale did not respond in time.";
  return text;
}

interface DaemonConfig {
  listen: string;
  passwordSet: boolean;
  relayEnabled: boolean;
}

async function readDaemonConfig(): Promise<DaemonConfig> {
  const home = process.env.PASEO_HOME || join(homedir(), ".paseo");
  let daemon: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(await readFile(join(home, "config.json"), "utf8")) as {
      daemon?: Record<string, unknown>;
    };
    daemon = parsed.daemon ?? {};
  } catch {
    // A missing config means the daemon is using its defaults.
  }
  const auth = daemon.auth as { password?: unknown } | undefined;
  const relay = daemon.relay as { enabled?: unknown } | undefined;
  return {
    listen:
      process.env.PASEO_LISTEN ||
      (typeof daemon.listen === "string" ? daemon.listen : DEFAULT_LISTEN),
    passwordSet: Boolean(process.env.PASEO_PASSWORD) || Boolean(auth?.password),
    relayEnabled: relay?.enabled === true,
  };
}

function backendState(value: unknown): TailscaleStatus["tailscale"] {
  switch (value) {
    case "Running":
      return { state: "running", message: null };
    case "NeedsLogin":
    case "NeedsMachineAuth":
      return { state: "needs-login", message: "Sign in to Tailscale on this computer." };
    default:
      return { state: "stopped", message: "Tailscale is turned off on this computer." };
  }
}

export async function readStatus(): Promise<TailscaleStatus> {
  const config = await readDaemonConfig();
  const listen = parseListen(config.listen);
  const daemon = {
    listen: config.listen,
    port: listen?.port ?? null,
    passwordSet: config.passwordSet,
    relayEnabled: config.relayEnabled,
  };
  const unavailable = (
    tailscale: TailscaleStatus["tailscale"],
    message: string,
  ): TailscaleStatus => ({
    tailscale,
    self: null,
    devices: [],
    daemon,
    access: { state: "unavailable", message },
    connect: null,
  });

  let raw: RawStatus;
  try {
    raw = JSON.parse(await runCli(["status", "--json"])) as RawStatus;
  } catch (error) {
    if (error instanceof CliMissingError) {
      return unavailable({ state: "missing", message: error.message }, error.message);
    }
    const message = friendlyFailure(error);
    const state = isPermissionFailure(failureText(error)) ? "needs-permission" : "error";
    return unavailable({ state, message }, message);
  }

  const tailscale = backendState(raw.BackendState);
  if (tailscale.state !== "running") {
    return unavailable(tailscale, tailscale.message ?? "Tailscale is not running.");
  }

  const ip = ipv4Of(raw.Self);
  const base = {
    tailscale,
    self: raw.Self && ip ? { name: nodeName(raw.Self), ip } : null,
    devices: summarizeDevices(raw),
    daemon,
  };
  if (!ip) {
    return {
      ...base,
      access: { state: "unavailable", message: "This computer has no Tailscale IPv4 address." },
      connect: null,
    };
  }
  if (!listen) {
    return {
      ...base,
      access: {
        state: "unavailable",
        message: `Paseo listens on ${config.listen}, which cannot be shared over Tailscale.`,
      },
      connect: null,
    };
  }

  const connect = { host: ip, port: listen.port };
  const mode = listenMode(listen.host, allIps(raw.Self));
  if (mode === "direct") {
    return {
      ...base,
      access: { state: "direct", message: "Paseo already listens on a Tailscale-reachable address." },
      connect,
    };
  }
  if (mode === "unsupported") {
    return {
      ...base,
      access: {
        state: "unavailable",
        message: `Paseo listens only on ${listen.host}, which Tailscale cannot forward to safely.`,
      },
      connect: null,
    };
  }

  try {
    const serve = JSON.parse(await runCli(["serve", "status", "--json"]));
    const state = readAccess(serve, listen.port, forwardTarget(listen));
    return {
      ...base,
      access: {
        state,
        message:
          state === "conflict"
            ? `Tailscale port ${listen.port} is already used by another service, so it was left alone.`
            : null,
      },
      connect: state === "conflict" ? null : connect,
    };
  } catch (error) {
    return {
      ...base,
      access: { state: "unavailable", message: friendlyFailure(error) },
      connect: null,
    };
  }
}

let accessQueue: Promise<unknown> = Promise.resolve();

async function applyAccess(enabled: boolean): Promise<TailscaleStatus> {
  const status = await readStatus();
  const { state, message } = status.access;
  const wanted = enabled ? "on" : "off";
  if (state === wanted) return status;
  if (state !== "on" && state !== "off") {
    throw new Error(
      state === "direct"
        ? "Paseo is already reachable directly, so there is nothing to change here."
        : (message ?? "Phone access cannot be changed right now."),
    );
  }
  const config = await readDaemonConfig();
  const listen = parseListen(config.listen);
  if (!listen) throw new Error("Paseo's listen address cannot be shared over Tailscale.");
  try {
    await runCli(enabled ? serveOnArgs(listen.port, forwardTarget(listen)) : serveOffArgs(listen.port));
  } catch (error) {
    throw new Error(friendlyFailure(error));
  }
  const updated = await readStatus();
  if (updated.access.state !== wanted) {
    throw new Error("Tailscale did not apply the change. Check the Tailscale app and try again.");
  }
  return updated;
}

export function changeAccess(enabled: boolean): Promise<TailscaleStatus> {
  const result = accessQueue.then(() => applyAccess(enabled));
  accessQueue = result.catch(() => undefined);
  return result;
}

function probeOnce(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const req = request(
      url,
      { method: "GET", agent: false, timeout: PROBE_TIMEOUT_MS, headers: { accept: "*/*" } },
      (response) => {
        const ok = (response.statusCode ?? 500) < 400;
        response.destroy();
        if (ok) resolve(Math.round(performance.now() - started));
        else reject(new Error(`HTTP ${response.statusCode}`));
      },
    );
    const deadline = setTimeout(() => req.destroy(new Error("timeout")), PROBE_TIMEOUT_MS);
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.on("close", () => clearTimeout(deadline));
    req.end();
  });
}

async function probe(label: string, url: string): Promise<RelayProbe> {
  const results = await Promise.allSettled(
    Array.from({ length: PROBE_SAMPLES }, () => probeOnce(url)),
  );
  const times = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  return {
    label,
    medianMs: median(times),
    failures: PROBE_SAMPLES - times.length,
    samples: PROBE_SAMPLES,
  };
}

export async function runRelayCheck(): Promise<RelayCheck> {
  const [relay, baseline] = await Promise.all([
    probe("Paseo relay", "https://relay.paseo.sh/health"),
    probe("paseo.sh", "https://paseo.sh/llms.txt"),
  ]);
  return {
    verdict: relayVerdict(relay, baseline),
    relay,
    baseline,
    checkedAt: new Date().toISOString(),
  };
}
