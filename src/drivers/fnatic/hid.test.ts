import assert from "node:assert/strict";
import test from "node:test";
import { FnaticBoltHidClient } from "./hid.ts";
import {
  FNATIC_BUTTONS,
  FNATIC_PRODUCT_ID_RECEIVER,
  FNATIC_PRODUCT_ID_WIRED,
  FNATIC_USAGE,
  FNATIC_USAGE_PAGE,
  FNATIC_VENDOR_ID,
  type FnaticBoltSensor,
  type FnaticButtonAction,
} from "../../fnatic/index.ts";

type Listener = (event: HIDInputReportEvent) => void;

interface ProfileState {
  sensor: FnaticBoltSensor;
  backlight: { type: number; color: string; speed: number };
  brightness: number;
  buttons: Map<number, FnaticButtonAction>;
}

function report(reportId: number): HIDReportInfo {
  return { reportId, items: [{ reportSize: 8, reportCount: 64 }] } as unknown as HIDReportInfo;
}

function fakeDevice(options: { productId?: number; usagePage?: number } = {}) {
  const state = {
    active: 0,
    wireless: true,
    battery: 36,
    profiles: Array.from({ length: 4 }, (): ProfileState => ({
      sensor: {
        cpiX: 1200,
        cpiY: 1200,
        liftOff: 1,
        angleSnapping: false,
        sleepMinutes: 3,
        debounceMs: 4,
        reportRateHz: 1000,
      },
      backlight: { type: 1, color: "#00ffff", speed: 3 },
      brightness: 2,
      buttons: new Map(
        FNATIC_BUTTONS.map((button) => [
          button.subcommand,
          { type: 1, params: [button.defaultBit] } satisfies FnaticButtonAction,
        ]),
      ),
    })),
  };
  const sent: Uint8Array[] = [];
  const listeners = new Set<Listener>();
  const emit = (bytes: Uint8Array) => {
    const event = { reportId: 0, data: new DataView(bytes.buffer) } as unknown as HIDInputReportEvent;
    for (const listener of [...listeners]) listener(event);
  };
  const reply = (bytes: number[]): Uint8Array => {
    const out = new Uint8Array(64);
    out.set(bytes);
    return out;
  };

  const handle = (request: Uint8Array): Uint8Array | null => {
    const command = request[0]!;
    const profile = request[1]!;
    const subcommand = request[2]!;
    if (command === 0x03) return reply([0x03, 0x05, 0x00, 0x81]);
    if (command === 0x0c) return reply([0x0c, state.battery]);
    if (command === 0x11) return reply([0x11, state.wireless ? 1 : 0]);
    if (command === 0x01) return reply([0x01, state.active]);
    if (command === 0x02) {
      state.active = profile;
      return null;
    }
    if (command === 0x07) {
      const target = state.profiles[profile]!;
      if (subcommand === 0x05) {
        const sensor = target.sensor;
        return reply([
          0x07, profile, 0x05,
          sensor.cpiX & 0xff, sensor.cpiX >> 8,
          sensor.cpiY & 0xff, sensor.cpiY >> 8,
          sensor.liftOff,
          sensor.angleSnapping ? 1 : 0,
          sensor.sleepMinutes,
          sensor.debounceMs,
          sensor.reportRateHz & 0xff, sensor.reportRateHz >> 8,
        ]);
      }
      if (subcommand === 0x01) {
        const backlight = target.backlight;
        const color = backlight.color;
        return reply([
          0x07, profile, 0x01, backlight.type,
          Number.parseInt(color.slice(1, 3), 16),
          Number.parseInt(color.slice(3, 5), 16),
          Number.parseInt(color.slice(5, 7), 16),
          backlight.speed,
        ]);
      }
      if (subcommand === 0x02) return reply([0x07, profile, 0x02, target.brightness]);
      if (subcommand >= 0x0b && subcommand <= 0x10) {
        const action = target.buttons.get(subcommand);
        return action
          ? reply([0x07, profile, subcommand, action.type, ...action.params])
          : null;
      }
      return null;
    }
    if (command === 0x08) {
      const target = state.profiles[profile]!;
      if (subcommand === 0x05) {
        target.sensor = {
          cpiX: request[3]! | (request[4]! << 8),
          cpiY: request[5]! | (request[6]! << 8),
          liftOff: request[7]!,
          angleSnapping: request[8] === 1,
          sleepMinutes: request[9]!,
          debounceMs: request[10]!,
          reportRateHz: request[11]! | (request[12]! << 8),
        };
      } else if (subcommand === 0x01) {
        const [r, g, b] = [request[4]!, request[5]!, request[6]!];
        target.backlight = {
          type: request[3]!,
          color: `#${[r, g, b].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`,
          speed: request[7]!,
        };
      } else if (subcommand === 0x02) {
        target.brightness = request[3]!;
      } else if (subcommand >= 0x0b && subcommand <= 0x10) {
        const type = request[3]!;
        const params = type === 2
          ? [request[4]!, request[5]!, request[6]!]
          : [request[4]!];
        target.buttons.set(subcommand, { type, params });
      }
      return null;
    }
    return null;
  };

  const device = {
    vendorId: FNATIC_VENDOR_ID,
    productId: options.productId ?? FNATIC_PRODUCT_ID_RECEIVER,
    productName: "FNATIC BOLT Mouse",
    opened: false,
    collections: [{
      usagePage: options.usagePage ?? FNATIC_USAGE_PAGE,
      usage: FNATIC_USAGE,
      inputReports: [report(0)],
      outputReports: [report(0)],
      featureReports: [],
      children: [],
    }],
    open: async () => { (device as { opened: boolean }).opened = true; },
    close: async () => {},
    addEventListener: (_type: string, listener: Listener) => { listeners.add(listener); },
    removeEventListener: (_type: string, listener: Listener) => { listeners.delete(listener); },
    sendReport: async (_reportId: number, data: Uint8Array) => {
      const request = new Uint8Array(data);
      sent.push(request);
      const answer = handle(request);
      if (answer) queueMicrotask(() => emit(answer));
    },
  } as unknown as HIDDevice;
  return { device, sent, state };
}

test("isSupported needs the Fnatic IDs and the 0x00FF vendor collection", () => {
  assert.equal(FnaticBoltHidClient.isSupported(fakeDevice().device), true);
  assert.equal(FnaticBoltHidClient.isSupported(fakeDevice({ productId: FNATIC_PRODUCT_ID_WIRED }).device), true);
  assert.equal(FnaticBoltHidClient.isSupported(fakeDevice({ usagePage: 0xff01 }).device), false);
});

test("readStatus reports battery, sensor, profile and lighting", async () => {
  const { device } = fakeDevice();
  const client = new FnaticBoltHidClient(device);
  const status = await client.readStatus();

  assert.equal(status.brand, "Fnatic");
  assert.equal(status.name, "FNATIC BOLT Mouse");
  assert.equal(status.batteryPercent, 36);
  assert.equal(status.batteryState, "Discharging");
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.dpi, 1200);
  assert.equal(status.pollingRateHz, 1000);
  assert.deepEqual(status.supportedPollingRates, [125, 250, 500, 1000]);
  assert.equal(status.activeProfile, 1);
  assert.equal(status.profileCount, 4);
  assert.equal(status.liftOffDistance, "Low");
  assert.equal(status.angleSnapping, false);
  assert.equal(status.sleepTimeout, 180);
  assert.equal(status.debounceMs, 4);
  assert.deepEqual(status.firmware, ["Mouse 0.81.5"]);
  assert.equal(status.lighting?.mode, "Static");
  assert.equal(status.lighting?.color, "#00ffff");
  assert.equal(status.lighting?.brightness, 50);
  assert.equal(status.ui?.settingsReady, true);
  assert.equal(client.getDpiOptions()[0], 100);
  assert.equal(client.getDpiOptions()[1], 150);
  assert.deepEqual(status.buttonMappings, {
    Left: "Default",
    Right: "Default",
    Middle: "Default",
    Forward: "Default",
    Backward: "Default",
    DPI: "Default",
  });
  assert.ok(status.buttonOptions?.includes("Left click"));
  assert.ok(status.buttonOptions?.includes("Play/Pause"));
  assert.deepEqual(status.defaultButtonMappings, {
    Left: "Default",
    Right: "Default",
    Middle: "Default",
    Forward: "Default",
    Backward: "Default",
    DPI: "Default",
  });
  assert.deepEqual(status.fixedButtons, ["Left"]);
});

test("readStatus reports the charge level over the cable", async () => {
  const { device } = fakeDevice({ productId: FNATIC_PRODUCT_ID_WIRED });
  const status = await new FnaticBoltHidClient(device).readStatus();
  assert.equal(status.connectionType, "Wired");
  assert.equal(status.batteryPercent, 36);
  assert.equal(status.batteryState, "Charging");
});

test("a receiver with no wireless link reports no stale battery", async () => {
  const { device, state } = fakeDevice();
  state.wireless = false;
  const status = await new FnaticBoltHidClient(device).readStatus();
  assert.equal(status.connectionType, "Wireless");
  assert.equal(status.batteryPercent, null);
  assert.equal(status.batteryState, "Unknown");
});

test("setDpi writes 08 pp 05 and verifies the read-back", async () => {
  const { device, sent, state } = fakeDevice();
  const client = new FnaticBoltHidClient(device);
  await client.readStatus();
  sent.length = 0;

  assert.equal(await client.setDpi(1600), 1600);
  const write = sent.find((bytes) => bytes[0] === 0x08 && bytes[2] === 0x05);
  assert.ok(write);
  assert.deepEqual([...write.subarray(0, 13)], [0x08, 0x00, 0x05, 0x40, 0x06, 0x40, 0x06, 0x01, 0x00, 0x03, 0x04, 0xe8, 0x03]);
  assert.equal(state.profiles[0]!.sensor.cpiX, 1600);
});

test("setPollingRate, debounce, sleep, lift-off and angle snapping share the sensor block", async () => {
  const { device } = fakeDevice();
  const client = new FnaticBoltHidClient(device);
  await client.readStatus();

  assert.equal(await client.setPollingRate(500), 500);
  assert.equal(await client.setDebounceTime(8), 8);
  assert.equal(await client.setSleepTimeout(300), 300);
  assert.equal(await client.setLiftOffDistance("High"), "High");
  assert.equal(await client.setAngleSnapping(true), true);
});

test("setLighting writes the backlight and brightness and reads them back", async () => {
  const { device, sent } = fakeDevice();
  const client = new FnaticBoltHidClient(device);
  await client.readStatus();
  sent.length = 0;

  const lighting = await client.setLighting({
    zone: "Scroll wheel",
    modes: ["Static"],
    mode: "Static",
    color: "#ff001e",
    color2: null,
    colorModes: ["Static"],
    dualColorModes: [],
    reactiveModes: [],
    speeds: [1, 2, 3],
    speed: 3,
    brightness: 50,
    brightnessLevels: [0, 25, 50, 75, 100],
  });

  assert.equal(lighting.mode, "Static");
  assert.equal(lighting.color, "#ff001e");
  assert.equal(lighting.speed, 3);
  assert.equal(lighting.brightness, 50);
  const backlightWrite = sent.find((bytes) => bytes[0] === 0x08 && bytes[2] === 0x01);
  assert.ok(backlightWrite);
  assert.deepEqual([...backlightWrite.subarray(0, 8)], [0x08, 0x00, 0x01, 0x01, 0xff, 0x00, 0x1e, 0x03]);
  const brightnessWrite = sent.find((bytes) => bytes[0] === 0x08 && bytes[2] === 0x02);
  assert.ok(brightnessWrite);
  assert.equal(brightnessWrite[3], 2);
});

test("setButtonMapping writes a remap and a media action", async () => {
  const { device, sent, state } = fakeDevice();
  const client = new FnaticBoltHidClient(device);
  await client.readStatus();
  sent.length = 0;

  await client.setButtonMapping("Forward", "Backward");
  const remap = sent.find((bytes) => bytes[0] === 0x08 && bytes[2] === 0x0e);
  assert.ok(remap);
  assert.deepEqual([...remap.subarray(0, 5)], [0x08, 0x00, 0x0e, 0x04, 0x05]);
  assert.deepEqual(state.profiles[0]!.buttons.get(0x0e), { type: 4, params: [5] });

  await client.setButtonMapping("DPI", "Play/Pause");
  const media = sent.find((bytes) => bytes[0] === 0x08 && bytes[2] === 0x10);
  assert.ok(media);
  assert.deepEqual([...media.subarray(0, 5)], [0x08, 0x00, 0x10, 0x03, 0x01]);
});

test("resetButtonMappings writes the default bit for all six buttons", async () => {
  const { device, sent, state } = fakeDevice();
  const client = new FnaticBoltHidClient(device);
  await client.readStatus();
  state.profiles[0]!.buttons.set(0x0e, { type: 4, params: [5] });
  state.profiles[0]!.buttons.set(0x10, { type: 3, params: [1] });
  sent.length = 0;

  await client.resetButtonMappings();
  const writes = sent.filter(
    (bytes) => bytes[0] === 0x08 && bytes[2]! >= 0x0b && bytes[2]! <= 0x10,
  );
  assert.deepEqual(writes.map((bytes) => [...bytes.subarray(0, 5)]), [
    [0x08, 0x00, 0x0b, 0x01, 0x01],
    [0x08, 0x00, 0x0c, 0x01, 0x02],
    [0x08, 0x00, 0x0d, 0x01, 0x04],
    [0x08, 0x00, 0x0e, 0x01, 0x08],
    [0x08, 0x00, 0x0f, 0x01, 0x10],
    [0x08, 0x00, 0x10, 0x01, 0x20],
  ]);
  assert.deepEqual(state.profiles[0]!.buttons.get(0x0e), { type: 1, params: [8] });
  assert.deepEqual(state.profiles[0]!.buttons.get(0x10), { type: 1, params: [32] });
});

test("setProfile activates the 0-based profile and reads back the active one", async () => {
  const { device, sent, state } = fakeDevice();
  const client = new FnaticBoltHidClient(device);
  await client.readStatus();
  sent.length = 0;

  assert.equal(await client.setProfile(3), 3);
  assert.equal(state.active, 2);
  assert.deepEqual([...sent[0]!.subarray(0, 3)], [0x02, 0x02, 0x00]);
});
