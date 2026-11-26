import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { TailscaleScreen } from "./client/screen";

function TailscaleItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="Waypoints"
      active={currentScreen?.screenId === "main"}
      onPress={() => openScreen({ screenId: "main" })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  client.addScreen({ id: "main", title: "Tailscale", Component: TailscaleScreen });
  client.addSidebarFooterItem({ id: "main", title: "Tailscale", Component: TailscaleItem });
  client.addCommandCenterItem({
    id: "open-tailscale",
    title: "Open Tailscale Connect",
    icon: "Waypoints",
    context: "global",
    keywords: ["tailscale", "phone", "mobile", "relay", "connect"],
    onSelect({ openScreen }) {
      openScreen({ screenId: "main" });
    },
  });
  return () => {};
}
