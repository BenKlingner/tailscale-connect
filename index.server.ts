import type { PluginServerContext } from "@getpaseo/plugin/server";
import { changeAccess, readStatus, runRelayCheck } from "./server/tailscale";
import { checkRelay, getStatus, setAccess } from "./shared/contract";

export default function contribute(server: PluginServerContext) {
  server.handle(getStatus, () => readStatus());
  server.handle(setAccess, ({ enabled }) => changeAccess(enabled));
  server.handle(checkRelay, () => runRelayCheck());
  return () => {};
}
