import assert from "node:assert/strict";
import { test } from "node:test";
import {
  forwardTarget,
  listenMode,
  median,
  parseListen,
  readAccess,
  relayVerdict,
  serveOffArgs,
  serveOnArgs,
  summarizeDevices,
} from "./logic.ts";

const probe = (medianMs: number | null, failures = 0) => ({
  label: "x",
  medianMs,
  failures,
  samples: 4,
});

test("parseListen accepts host:port forms and rejects sockets", () => {
  assert.deepEqual(parseListen("127.0.0.1:6767"), { host: "127.0.0.1", port: 6767 });
  assert.deepEqual(parseListen("[::1]:6767"), { host: "::1", port: 6767 });
  assert.equal(parseListen("/run/paseo.sock"), null);
  assert.equal(parseListen("unix:///run/paseo.sock"), null);
  assert.equal(parseListen("127.0.0.1:70000"), null);
});

test("listenMode only forwards loopback daemons", () => {
  assert.equal(listenMode("127.0.0.1", []), "forward");
  assert.equal(listenMode("localhost", []), "forward");
  assert.equal(listenMode("0.0.0.0", []), "direct");
  assert.equal(listenMode("100.1.2.3", ["100.1.2.3"]), "direct");
  assert.equal(listenMode("192.168.1.5", ["100.1.2.3"]), "unsupported");
});

test("forwardTarget normalizes hosts", () => {
  assert.equal(forwardTarget({ host: "localhost", port: 6767 }), "127.0.0.1:6767");
  assert.equal(forwardTarget({ host: "::1", port: 6767 }), "[::1]:6767");
});

test("readAccess never claims a port owned by something else", () => {
  const target = "127.0.0.1:6767";
  assert.equal(readAccess({ TCP: { "8443": { TCPForward: "x" } } }, 6767, target), "off");
  assert.equal(readAccess({ TCP: { "6767": { TCPForward: target } } }, 6767, target), "on");
  assert.equal(
    readAccess({ TCP: { "6767": { TCPForward: "127.0.0.1:9" } } }, 6767, target),
    "conflict",
  );
  assert.equal(readAccess({ TCP: { "6767": {} } }, 6767, target), "conflict");
  assert.equal(readAccess({ Foreground: { a: { TCP: { "6767": {} } } } }, 6767, target), "conflict");
});

test("serve commands target only the Paseo port", () => {
  assert.deepEqual(serveOnArgs(6767, "127.0.0.1:6767"), [
    "serve",
    "--bg",
    "--yes",
    "--tcp",
    "6767",
    "tcp://127.0.0.1:6767",
  ]);
  assert.deepEqual(serveOffArgs(6767), ["serve", "--yes", "--tcp=6767", "off"]);
});

test("summarizeDevices puts online phones first", () => {
  const devices = summarizeDevices({
    Peer: {
      a: { HostName: "Desk", DNSName: "desk.t.ts.net.", OS: "linux", Online: true },
      b: { DNSName: "old-phone.t.ts.net.", OS: "iOS", Online: false },
      c: {
        DNSName: "pixel.t.ts.net.",
        OS: "android",
        Online: true,
        TailscaleIPs: ["fd7a::1", "100.1.1.1"],
      },
    },
  });
  assert.deepEqual(
    devices.map((device) => device.name),
    ["pixel", "old-phone", "desk"],
  );
  assert.equal(devices[0]?.ip, "100.1.1.1");
  assert.deepEqual(summarizeDevices({ Peer: null }), []);
});

test("median handles odd, even, and empty lists", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 6]), 3);
  assert.equal(median([]), null);
});

test("relayVerdict separates healthy, degraded, and down", () => {
  assert.equal(relayVerdict(probe(200), probe(100)), "healthy");
  assert.equal(relayVerdict(probe(1100), probe(130)), "degraded");
  assert.equal(relayVerdict(probe(200, 1), probe(100)), "degraded");
  assert.equal(relayVerdict(probe(null, 4), probe(100)), "down");
});
