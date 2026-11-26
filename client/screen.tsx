import { useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { copyText, Icon, Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import {
  checkRelay,
  getStatus,
  setAccess,
  type RelayCheck,
  type RelayProbe,
  type TailscaleDevice,
  type TailscaleStatus,
} from "../shared/contract";

const STATUS_KEY = ["tailscale-status"];
const STATUS_REFRESH_MS = 15_000;

type Theme = PluginScreenProps["theme"];

function createStyles(theme: Theme, compact: boolean) {
  const { colors } = theme;
  return {
    screen: { flex: 1, backgroundColor: colors.surface0 },
    content: {
      width: "100%" as const,
      maxWidth: 720,
      alignSelf: "center" as const,
      padding: compact ? 16 : 24,
      gap: compact ? 12 : 16,
    },
    card: {
      backgroundColor: colors.surface1,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 12,
      padding: compact ? 14 : 18,
      gap: 12,
    },
    headerRow: {
      flexDirection: compact ? ("column" as const) : ("row" as const),
      alignItems: compact ? ("stretch" as const) : ("center" as const),
      justifyContent: "space-between" as const,
      gap: 12,
    },
    grow: { flexShrink: 1, gap: 4 },
    title: { color: colors.foreground, fontSize: 16, fontWeight: "600" as const },
    hero: { color: colors.foreground, fontSize: compact ? 20 : 22, fontWeight: "600" as const },
    body: { color: colors.foreground, fontSize: 14, lineHeight: 20 },
    muted: { color: colors.foregroundMuted, fontSize: 13, lineHeight: 18 },
    danger: { color: colors.statusDanger, fontSize: 13, lineHeight: 18 },
    warning: { color: colors.statusWarning, fontSize: 13, lineHeight: 18 },
    success: { color: colors.statusSuccess, fontSize: 13, lineHeight: 18 },
    row: { flexDirection: "row" as const, alignItems: "center" as const, gap: 10 },
    between: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      justifyContent: "space-between" as const,
      gap: 12,
    },
    field: {
      backgroundColor: colors.surface2,
      borderRadius: 8,
      paddingVertical: 8,
      paddingLeft: 12,
      paddingRight: 6,
    },
    fieldValue: { color: colors.foreground, fontSize: 15, fontWeight: "600" as const },
    primary: {
      minHeight: 44,
      paddingHorizontal: 16,
      borderRadius: 8,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      backgroundColor: colors.accent,
    },
    primaryText: { color: colors.accentForeground, fontSize: 14, fontWeight: "600" as const },
    secondary: {
      minHeight: 44,
      paddingHorizontal: 16,
      borderRadius: 8,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      backgroundColor: colors.surface2,
      borderColor: colors.border,
      borderWidth: 1,
    },
    secondaryText: { color: colors.foreground, fontSize: 14, fontWeight: "600" as const },
    iconButton: {
      width: 44,
      height: 44,
      alignItems: "center" as const,
      justifyContent: "center" as const,
    },
    dot: { width: 8, height: 8, borderRadius: 4 },
    modalActions: {
      flexDirection: compact ? ("column-reverse" as const) : ("row" as const),
      justifyContent: "flex-end" as const,
      gap: 8,
    },
    pressed: { opacity: 0.7 },
    disabled: { opacity: 0.5 },
  };
}

type Styles = ReturnType<typeof createStyles>;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function ActionButton({
  label,
  styles,
  variant = "primary",
  disabled,
  busy,
  onPress,
}: {
  label: string;
  styles: Styles;
  variant?: "primary" | "secondary";
  disabled?: boolean;
  busy?: boolean;
  onPress: () => void;
}) {
  const primary = variant === "primary";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled || busy), busy: Boolean(busy) }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        primary ? styles.primary : styles.secondary,
        pressed && styles.pressed,
        (disabled || busy) && styles.disabled,
      ]}
    >
      <Text style={primary ? styles.primaryText : styles.secondaryText}>
        {busy ? "Working…" : label}
      </Text>
    </Pressable>
  );
}

function Card({ styles, children }: { styles: Styles; children: ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

function CopyField({
  label,
  value,
  styles,
  theme,
}: {
  label: string;
  value: string;
  styles: Styles;
  theme: Theme;
}) {
  const toast = useToast();
  async function copy() {
    try {
      await copyText(value);
      toast.show(`${label} copied`, { variant: "success" });
    } catch {
      toast.error("Could not copy. Select the text and use Copy.");
    }
  }
  return (
    <View style={[styles.field, styles.between]}>
      <View style={styles.grow}>
        <Text style={styles.muted}>{label}</Text>
        <Text selectable style={styles.fieldValue}>
          {value}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Copy ${label.toLowerCase()}`}
        onPress={() => void copy()}
        style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
      >
        <Icon name="Copy" size={18} color={theme.colors.foregroundMuted} />
      </Pressable>
    </View>
  );
}

function DeviceRow({
  device,
  styles,
  theme,
}: {
  device: TailscaleDevice;
  styles: Styles;
  theme: Theme;
}) {
  const color = device.online ? theme.colors.statusSuccess : theme.colors.foregroundMuted;
  return (
    <View style={styles.between}>
      <View style={[styles.row, { flexShrink: 1 }]}>
        <Icon
          name={device.mobile ? "Smartphone" : "Monitor"}
          size={16}
          color={theme.colors.foregroundMuted}
        />
        <Text style={[styles.body, { flexShrink: 1 }]} numberOfLines={1}>
          {device.name}
        </Text>
      </View>
      <View style={styles.row}>
        <View style={[styles.dot, { backgroundColor: color }]} />
        <Text style={styles.muted}>{device.online ? "Online" : "Offline"}</Text>
      </View>
    </View>
  );
}

function accessHeadline(status: TailscaleStatus): { title: string; detail: string } {
  const { access, tailscale, self } = status;
  switch (access.state) {
    case "on":
      return {
        title: "Phone access is on",
        detail: `Devices on your Tailscale network can reach Paseo on ${self?.name ?? "this computer"}.`,
      };
    case "off":
      return {
        title: "Phone access is off",
        detail: "Turn it on to reach Paseo over Tailscale without using the relay.",
      };
    case "direct":
      return { title: "Phone access is available", detail: access.message ?? "" };
    case "conflict":
      return { title: "Port already in use", detail: access.message ?? "" };
    default:
      return {
        title: tailscale.state === "missing" ? "Tailscale is not installed" : "Tailscale needs attention",
        detail: access.message ?? tailscale.message ?? "",
      };
  }
}

function ConfirmModal({
  enabling,
  status,
  open,
  busy,
  styles,
  theme,
  onCancel,
  onConfirm,
}: {
  enabling: boolean;
  status: TailscaleStatus;
  open: boolean;
  busy: boolean;
  styles: Styles;
  theme: Theme;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      title={enabling ? "Turn on phone access?" : "Turn off phone access?"}
      icon={
        <Icon name={enabling ? "ShieldAlert" : "Unplug"} size={18} color={theme.colors.foreground} />
      }
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <Modal.Content>
        {enabling ? (
          <>
            <Text style={styles.body}>
              Unless your Tailscale access rules block them, these devices will be able to connect
              to Paseo and control its agents:
            </Text>
            {status.devices.length > 0 ? (
              status.devices.map((device) => (
                <DeviceRow key={device.id} device={device} styles={styles} theme={theme} />
              ))
            ) : (
              <Text style={styles.muted}>No other devices are on your Tailscale network yet.</Text>
            )}
            {!status.daemon.passwordSet ? (
              <Text style={styles.warning}>
                Paseo has no password, so a connection from any of these devices is not challenged.
              </Text>
            ) : null}
            <Text style={styles.muted}>
              This stays inside your Tailscale network and is not exposed to the public internet.
            </Text>
          </>
        ) : (
          <Text style={styles.body}>
            Phones using this connection will disconnect. If you are using this screen over
            Tailscale, you will lose access here too and need to turn it back on from this computer.
          </Text>
        )}
        <View style={styles.modalActions}>
          <ActionButton label="Cancel" variant="secondary" styles={styles} onPress={onCancel} />
          <ActionButton
            label={enabling ? "Turn on" : "Turn off"}
            styles={styles}
            busy={busy}
            onPress={onConfirm}
          />
        </View>
      </Modal.Content>
    </Modal>
  );
}

function ProbeLine({ probe, styles }: { probe: RelayProbe; styles: Styles }) {
  const speed = probe.medianMs === null ? "no response" : `${probe.medianMs} ms`;
  const failed = probe.failures > 0 ? `, ${probe.failures} of ${probe.samples} failed` : "";
  return (
    <View style={styles.between}>
      <Text style={styles.body}>{probe.label}</Text>
      <Text style={styles.muted}>
        {speed}
        {failed}
      </Text>
    </View>
  );
}

const RELAY_SUMMARY: Record<RelayCheck["verdict"], { text: string; tone: "success" | "warning" | "danger" }> = {
  healthy: { text: "The relay looks healthy from this computer.", tone: "success" },
  degraded: {
    text: "The relay is slow or unreliable from this computer. Phones may keep reconnecting.",
    tone: "warning",
  },
  down: { text: "This computer could not reach the relay.", tone: "danger" },
};

function RelayCard({ status, styles }: { status: TailscaleStatus; styles: Styles }) {
  const runCheck = useRpc(checkRelay);
  const check = useMutation({ mutationFn: () => runCheck({}) });
  const summary = check.data ? RELAY_SUMMARY[check.data.verdict] : null;
  return (
    <Card styles={styles}>
      <View style={styles.headerRow}>
        <View style={styles.grow}>
          <Text style={styles.title}>Relay health</Text>
          <Text style={styles.muted}>
            {status.daemon.relayEnabled
              ? "Compares the Paseo relay with paseo.sh from this computer."
              : "The relay is turned off for this Paseo host."}
          </Text>
        </View>
        <ActionButton
          label={check.data ? "Check again" : "Check relay"}
          variant="secondary"
          styles={styles}
          busy={check.isPending}
          onPress={() => check.mutate()}
        />
      </View>
      {check.error ? <Text style={styles.danger}>{errorText(check.error)}</Text> : null}
      {check.data && summary ? (
        <>
          <Text style={styles[summary.tone]}>{summary.text}</Text>
          <ProbeLine probe={check.data.relay} styles={styles} />
          <ProbeLine probe={check.data.baseline} styles={styles} />
        </>
      ) : null}
    </Card>
  );
}

export function TailscaleScreen({ theme, layout }: PluginScreenProps) {
  const styles = useMemo(() => createStyles(theme, layout.compact), [theme, layout.compact]);
  const fetchStatus = useRpc(getStatus);
  const changeAccess = useRpc(setAccess);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);

  const statusQuery = useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => fetchStatus({}),
    refetchInterval: STATUS_REFRESH_MS,
  });
  const status = statusQuery.data;
  const isOn = status?.access.state === "on";

  const access = useMutation({
    mutationFn: (enabled: boolean) => changeAccess({ enabled }),
    onSuccess: (next, enabled) => {
      queryClient.setQueryData(STATUS_KEY, next);
      setConfirming(false);
      toast.show(enabled ? "Phone access is on" : "Phone access is off", { variant: "success" });
    },
    onError: (error) => {
      setConfirming(false);
      toast.error(errorText(error));
    },
  });

  if (!status) {
    return (
      <View style={[styles.screen, styles.content]}>
        {statusQuery.error ? (
          <Card styles={styles}>
            <Text style={styles.danger}>{errorText(statusQuery.error)}</Text>
            <ActionButton
              label="Try again"
              variant="secondary"
              styles={styles}
              onPress={() => void statusQuery.refetch()}
            />
          </Card>
        ) : (
          <ActivityIndicator color={theme.colors.foregroundMuted} />
        )}
      </View>
    );
  }

  const headline = accessHeadline(status);
  const canToggle = status.access.state === "on" || status.access.state === "off";
  const reachable = status.access.state === "on" || status.access.state === "direct";
  const phones = status.devices.filter((device) => device.mobile);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Card styles={styles}>
        <View style={styles.headerRow}>
          <View style={styles.grow}>
            <Text style={styles.hero}>{headline.title}</Text>
            {headline.detail ? <Text style={styles.muted}>{headline.detail}</Text> : null}
          </View>
          {canToggle ? (
            <ActionButton
              label={isOn ? "Turn off" : "Turn on"}
              variant={isOn ? "secondary" : "primary"}
              styles={styles}
              onPress={() => setConfirming(true)}
            />
          ) : null}
        </View>
        {status.tailscale.state === "missing" ? (
          <Text style={styles.muted}>Install it from tailscale.com/download, then come back.</Text>
        ) : null}
        {statusQuery.error ? (
          <Text style={styles.warning}>
            Could not refresh, showing the last known state. {errorText(statusQuery.error)}
          </Text>
        ) : null}
      </Card>

      {reachable && status.connect ? (
        <Card styles={styles}>
          <Text style={styles.title}>Connect your phone</Text>
          <Text style={styles.body}>
            1. Turn on Tailscale on your phone.{"\n"}2. In Paseo, open Settings, then Add host, then
            Direct connection.{"\n"}3. Enter these details, leave Use SSL off, and tap Connect.
          </Text>
          <CopyField label="Host" value={status.connect.host} styles={styles} theme={theme} />
          <CopyField
            label="Port"
            value={String(status.connect.port)}
            styles={styles}
            theme={theme}
          />
          {phones.length === 0 ? (
            <Text style={styles.warning}>
              No phone is on your Tailscale network yet. Install Tailscale on it and sign in to the
              same account.
            </Text>
          ) : null}
        </Card>
      ) : null}

      {status.tailscale.state === "running" ? (
        <Card styles={styles}>
          <Text style={styles.title}>Devices on your Tailscale network</Text>
          {status.devices.length > 0 ? (
            status.devices.map((device) => (
              <DeviceRow key={device.id} device={device} styles={styles} theme={theme} />
            ))
          ) : (
            <Text style={styles.muted}>No other devices yet.</Text>
          )}
          <Text style={status.daemon.passwordSet ? styles.muted : styles.warning}>
            {status.daemon.passwordSet
              ? "Paseo requires a password for every connection."
              : "Paseo has no password. While phone access is on, rely on Tailscale access rules or set one with: paseo daemon set-password"}
          </Text>
        </Card>
      ) : null}

      <RelayCard status={status} styles={styles} />

      <ConfirmModal
        enabling={!isOn}
        status={status}
        open={confirming}
        busy={access.isPending}
        styles={styles}
        theme={theme}
        onCancel={() => setConfirming(false)}
        onConfirm={() => access.mutate(!isOn)}
      />
    </ScrollView>
  );
}
