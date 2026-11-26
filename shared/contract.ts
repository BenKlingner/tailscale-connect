import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const deviceSchema = z.object({
  id: z.string(),
  name: z.string(),
  os: z.string(),
  ip: z.string().nullable(),
  online: z.boolean(),
  mobile: z.boolean(),
});

export const statusSchema = z.object({
  tailscale: z.object({
    state: z.enum(["missing", "stopped", "needs-login", "needs-permission", "running", "error"]),
    message: z.string().nullable(),
  }),
  self: z.object({ name: z.string(), ip: z.string() }).nullable(),
  devices: z.array(deviceSchema),
  daemon: z.object({
    listen: z.string(),
    port: z.number().nullable(),
    passwordSet: z.boolean(),
    relayEnabled: z.boolean(),
  }),
  access: z.object({
    state: z.enum(["on", "off", "direct", "conflict", "unavailable"]),
    message: z.string().nullable(),
  }),
  connect: z.object({ host: z.string(), port: z.number() }).nullable(),
});

const probeSchema = z.object({
  label: z.string(),
  medianMs: z.number().nullable(),
  failures: z.number(),
  samples: z.number(),
});

export const relayCheckSchema = z.object({
  verdict: z.enum(["healthy", "degraded", "down"]),
  relay: probeSchema,
  baseline: probeSchema,
  checkedAt: z.string(),
});

export type TailscaleStatus = z.infer<typeof statusSchema>;
export type TailscaleDevice = z.infer<typeof deviceSchema>;
export type AccessState = TailscaleStatus["access"]["state"];
export type RelayProbe = z.infer<typeof probeSchema>;
export type RelayCheck = z.infer<typeof relayCheckSchema>;

export const getStatus = defineRpc({
  name: "status.get",
  input: z.object({}),
  output: statusSchema,
});

export const setAccess = defineRpc({
  name: "access.set",
  input: z.object({ enabled: z.boolean() }),
  output: statusSchema,
});

export const checkRelay = defineRpc({
  name: "relay.check",
  input: z.object({}),
  output: relayCheckSchema,
});
