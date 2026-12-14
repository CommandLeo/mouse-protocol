import assert from "node:assert/strict";
import test from "node:test";
import {
  FNATIC_BUTTONS,
  FNATIC_BUTTON_OPTIONS,
  fnaticButtonActionForLabel,
  fnaticButtonActionLabel,
  fnaticDpiStep,
  fnaticEncodeBacklight,
  fnaticEncodeButton,
  fnaticEncodeSensor,
  fnaticParseBacklight,
  fnaticParseButton,
  fnaticParseFirmware,
  fnaticParseSensor,
} from "./index.ts";

/** A captured 64-byte report, from the hex dump. */
function frame(hex: string): Uint8Array {
  const out = new Uint8Array(64);
  out.set(hex.trim().split(/\s+/).map((byte) => Number.parseInt(byte, 16)));
  return out;
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join(" ");
}

test("firmware 03 05 00 81 is 0.81.5 and gets 50-DPI steps on the dongle", () => {
  assert.equal(fnaticParseFirmware(frame("03 05 00 81")), "0.81.5");
  assert.equal(fnaticDpiStep("0.81.5", true), 50);
  assert.equal(fnaticDpiStep("0.81.2", true), 100);
  assert.equal(fnaticDpiStep("1.6.113", false), 50);
  assert.equal(fnaticDpiStep(null, true), 100);
});

test("sensor read from the capture decodes to the OP values", () => {
  assert.deepEqual(fnaticParseSensor(frame("07 00 05 b0 04 b0 04 01 00 03 04 e8 03")), {
    cpiX: 1200,
    cpiY: 1200,
    liftOff: 1,
    angleSnapping: false,
    sleepMinutes: 3,
    debounceMs: 4,
    reportRateHz: 1000,
  });
});

test("sensor write matches the captured DPI-800 frame", () => {
  const report = fnaticEncodeSensor(1, {
    cpiX: 800,
    cpiY: 800,
    liftOff: 1,
    angleSnapping: false,
    sleepMinutes: 3,
    debounceMs: 4,
    reportRateHz: 1000,
  });
  assert.equal(hex(report.subarray(0, 13)), "08 01 05 20 03 20 03 01 00 03 04 e8 03");
  assert.equal(report.length, 64);
});

test("backlight read and write match the captured solid-red frame", () => {
  assert.deepEqual(fnaticParseBacklight(frame("07 00 01 01 00 ff ff 03")), {
    type: 1,
    color: "#00ffff",
    speed: 3,
  });
  const report = fnaticEncodeBacklight(1, { type: 1, color: "#ff001e", speed: 3 });
  assert.deepEqual([...report.subarray(0, 8)], [0x08, 0x01, 0x01, 0x01, 0xff, 0x00, 0x1e, 0x03]);
});

test("button actions decode, encode and label", () => {
  const forward = FNATIC_BUTTONS.find((button) => button.name === "Forward")!;
  assert.deepEqual(fnaticParseButton(frame("07 00 0e 01 08")), { type: 1, params: [8] });
  assert.deepEqual(fnaticParseButton(frame("07 00 0e 04 05")), { type: 4, params: [5] });
  assert.deepEqual(fnaticParseButton(frame("07 00 0e 03 01")), { type: 3, params: [1] });
  assert.deepEqual(fnaticParseButton(frame("07 00 0e 02 e0 06 00")), { type: 2, params: [224, 6, 0] });

  assert.deepEqual(
    [...fnaticEncodeButton(0, forward, { type: 4, params: [5] }).subarray(0, 5)],
    [0x08, 0x00, 0x0e, 0x04, 0x05],
  );
  assert.deepEqual(
    [...fnaticEncodeButton(0, forward, { type: 1, params: [8] }).subarray(0, 5)],
    [0x08, 0x00, 0x0e, 0x01, 0x08],
  );

  assert.equal(fnaticButtonActionLabel({ type: 4, params: [5] }), "Backward");
  assert.equal(fnaticButtonActionLabel({ type: 3, params: [1] }), "Play/Pause");
  assert.equal(fnaticButtonActionLabel({ type: 2, params: [224, 6, 0] }), "L-Ctrl+C");
  assert.deepEqual(fnaticButtonActionForLabel("Backward", forward), { type: 4, params: [5] });
  assert.deepEqual(fnaticButtonActionForLabel("Default", forward), { type: 1, params: [8] });
  assert.equal(fnaticButtonActionForLabel("Nope", forward), null);
  assert.ok(FNATIC_BUTTON_OPTIONS.includes("Play/Pause"));
});
