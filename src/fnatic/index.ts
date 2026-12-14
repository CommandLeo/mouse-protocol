/**
 * Fnatic Bolt HID protocol.
 *
 * Decoded from the vendor's Fnatic OP 2.0.31 under Wine with Linux usbmon; see
 * `docs/fnatic-bolt.md` for the captured frames and verification notes.
 *
 * Transport: interface 1, vendor usage page 0x00FF, usage 0x0001. Reports are
 * 64 bytes with no report ID. Requests go to endpoint 0x02, replies come back
 * on 0x82 as `inputreport` events. Byte 0 is the command, byte 1 the profile
 * for the parameter commands, byte 2 the sub-command. There is no checksum.
 *
 * Reads use command 0x07; writes use 0x08 with the same value layout and are
 * never acknowledged. The caller confirms a write by reading it back.
 */

export const FNATIC_VENDOR_ID = 0x2f0e;
/** 2.4 GHz receiver. Both it and the cable report a battery level. */
export const FNATIC_PRODUCT_ID_RECEIVER = 0x0203;
/** USB cable. */
export const FNATIC_PRODUCT_ID_WIRED = 0x0204;
export const FNATIC_PRODUCT_IDS: readonly number[] = [
  FNATIC_PRODUCT_ID_RECEIVER,
  FNATIC_PRODUCT_ID_WIRED,
];

// The report descriptor is `06 ff 00 09 01`, and HID item data is
// little-endian, so the page is 0x00FF. The 0xFF00 collection in the same
// composite device is a different, 24-bit input-only collection.
export const FNATIC_USAGE_PAGE = 0x00ff;
export const FNATIC_USAGE = 0x0001;
export const FNATIC_REPORT_ID = 0;
export const FNATIC_REPORT_LENGTH = 64;

export const FNATIC_COMMAND = {
  activeProfile: 0x01,
  setActiveProfile: 0x02,
  firmware: 0x03,
  readParameter: 0x07,
  writeParameter: 0x08,
  battery: 0x0c,
  wireless: 0x11,
} as const;

export const FNATIC_PARAMETER = {
  backlight: 0x01,
  brightness: 0x02,
  sensor: 0x05,
} as const;

export const FNATIC_PROFILE_COUNT = 4;
export const FNATIC_POLLING_RATES: readonly number[] = [125, 250, 500, 1000];
export const FNATIC_DPI_MIN = 100;
export const FNATIC_DPI_MAX = 19_000;
export const FNATIC_DEBOUNCE_MIN = 1;
export const FNATIC_DEBOUNCE_MAX = 12;
export const FNATIC_SLEEP_MIN = 1;
export const FNATIC_SLEEP_MAX = 5;
export const FNATIC_LIGHT_SPEEDS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
export const FNATIC_BRIGHTNESS_PERCENT: readonly number[] = [0, 25, 50, 75, 100];

/** Wire effect values read from `07 pp 01` and written with `08 pp 01`. */
export const FNATIC_LIGHTING_MODES = [
  { mode: "Static", type: 1 },
  { mode: "Breathing single", type: 2 },
  { mode: "Fade", type: 3 },
  { mode: "Heartbeat", type: 4 },
  { mode: "Reactive", type: 5 },
] as const;

export type FnaticLightingMode = (typeof FNATIC_LIGHTING_MODES)[number]["mode"];

export interface FnaticBoltSensor {
  cpiX: number;
  cpiY: number;
  liftOff: number;
  angleSnapping: boolean;
  sleepMinutes: number;
  debounceMs: number;
  reportRateHz: number;
}

export interface FnaticBoltBacklight {
  type: number;
  color: string;
  speed: number;
}

/**
 * Button actions. OP calls these YOFREE actions:
 *   default 1 (factory action), combo 2 (three HID usages), media 3, remap 4.
 */
export const FNATIC_BUTTON_ACTION = {
  default: 1,
  combo: 2,
  media: 3,
  remap: 4,
} as const;

export interface FnaticButton {
  name: string;
  subcommand: number;
  defaultBit: number;
}

/** The six configurable buttons, in OP's order. */
export const FNATIC_BUTTONS: readonly FnaticButton[] = [
  { name: "Left", subcommand: 0x0b, defaultBit: 0x01 },
  { name: "Right", subcommand: 0x0c, defaultBit: 0x02 },
  { name: "Middle", subcommand: 0x0d, defaultBit: 0x04 },
  { name: "Forward", subcommand: 0x0e, defaultBit: 0x08 },
  { name: "Backward", subcommand: 0x0f, defaultBit: 0x10 },
  { name: "DPI", subcommand: 0x10, defaultBit: 0x20 },
];

/** Target values used by the remap action, from OP's button picker. */
export const FNATIC_REMAP_TARGETS = [
  { label: "Left click", value: 1 },
  { label: "Right click", value: 2 },
  { label: "Middle click", value: 3 },
  { label: "Forward", value: 4 },
  { label: "Backward", value: 5 },
  { label: "DPI", value: 6 },
] as const;

/** Media codes used by the media action, from OP's media picker. */
export const FNATIC_MEDIA_ACTIONS = [
  { label: "Play/Pause", value: 1 },
  { label: "Stop", value: 2 },
  { label: "Previous track", value: 3 },
  { label: "Next track", value: 4 },
  { label: "Mute", value: 5 },
  { label: "Volume up", value: 6 },
  { label: "Volume down", value: 7 },
] as const;

/**
 * Actions the generic OpenMouse remapper can select. Key combos are decoded
 * and preserved, but the generic card is a single select, so it cannot compose
 * a new three-key combo yet.
 */
export const FNATIC_BUTTON_OPTIONS: readonly string[] = [
  "Default",
  ...FNATIC_REMAP_TARGETS.map((entry) => entry.label),
  ...FNATIC_MEDIA_ACTIONS.map((entry) => entry.label),
];

export interface FnaticButtonAction {
  type: number;
  params: number[];
}

/** USB HID usages used by OP's key-combo picker, for readable labels. */
const FNATIC_KEY_NAMES: ReadonlyMap<number, string> = new Map<number, string>([
  [4, "A"], [5, "B"], [6, "C"], [7, "D"], [8, "E"], [9, "F"], [10, "G"],
  [11, "H"], [12, "I"], [13, "J"], [14, "K"], [15, "L"], [16, "M"],
  [17, "N"], [18, "O"], [19, "P"], [20, "Q"], [21, "R"], [22, "S"],
  [23, "T"], [24, "U"], [25, "V"], [26, "W"], [27, "X"], [28, "Y"], [29, "Z"],
  [30, "1"], [31, "2"], [32, "3"], [33, "4"], [34, "5"], [35, "6"],
  [36, "7"], [37, "8"], [38, "9"], [39, "0"],
  [40, "Enter"], [41, "Esc"], [42, "Backspace"], [43, "Tab"], [44, "Space"],
  [45, "-"], [46, "="], [47, "["], [48, "]"], [49, "\\"], [51, ";"],
  [52, "'"], [53, "`"], [54, ","], [55, "."], [56, "/"],
  [57, "Caps Lock"], [58, "F1"], [59, "F2"], [60, "F3"], [61, "F4"],
  [62, "F5"], [63, "F6"], [64, "F7"], [65, "F8"], [66, "F9"], [67, "F10"],
  [68, "F11"], [69, "F12"], [70, "Print Screen"], [71, "Scroll Lock"],
  [72, "Pause"], [73, "Insert"], [74, "Home"], [75, "Page Up"], [76, "Delete"],
  [77, "End"], [78, "Page Down"], [79, "Right"], [80, "Left"], [81, "Down"],
  [82, "Up"], [224, "L-Ctrl"], [225, "L-Shift"], [226, "L-Alt"], [227, "L-Win"],
  [228, "R-Ctrl"], [229, "R-Shift"], [230, "R-Alt"], [231, "R-Win"],
]);

export function fnaticEncodeButton(
  profile: number,
  button: FnaticButton,
  action: FnaticButtonAction,
): Uint8Array<ArrayBuffer> {
  return fnaticRequest(FNATIC_COMMAND.writeParameter, profile, button.subcommand, [
    action.type,
    ...action.params,
  ]);
}

export function fnaticParseButton(response: Uint8Array): FnaticButtonAction | null {
  if (response.length < 5 || response[0] !== FNATIC_COMMAND.readParameter) return null;
  const type = response[3]!;
  if (type === FNATIC_BUTTON_ACTION.combo) {
    if (response.length < 7) return null;
    return { type, params: [response[4]!, response[5]!, response[6]!] };
  }
  return { type, params: [response[4]!] };
}

export function fnaticButtonActionLabel(action: FnaticButtonAction): string {
  if (action.type === FNATIC_BUTTON_ACTION.default) return "Default";
  if (action.type === FNATIC_BUTTON_ACTION.remap) {
    const target = FNATIC_REMAP_TARGETS.find((entry) => entry.value === action.params[0]);
    return target?.label ?? `Remap (${action.params[0] ?? "?"})`;
  }
  if (action.type === FNATIC_BUTTON_ACTION.media) {
    const media = FNATIC_MEDIA_ACTIONS.find((entry) => entry.value === action.params[0]);
    return media?.label ?? `Media (${action.params[0] ?? "?"})`;
  }
  if (action.type === FNATIC_BUTTON_ACTION.combo) {
    const keys = action.params
      .filter((key) => key !== 0)
      .map((key) => FNATIC_KEY_NAMES.get(key) ?? `Key ${key}`);
    return keys.length > 0 ? keys.join("+") : "Key combo";
  }
  return `Custom (${action.type},${action.params.join(",")})`;
}

export function fnaticButtonActionForLabel(
  label: string,
  button: FnaticButton,
): FnaticButtonAction | null {
  if (label === "Default") {
    return { type: FNATIC_BUTTON_ACTION.default, params: [button.defaultBit] };
  }
  const remap = FNATIC_REMAP_TARGETS.find((entry) => entry.label === label);
  if (remap) return { type: FNATIC_BUTTON_ACTION.remap, params: [remap.value] };
  const media = FNATIC_MEDIA_ACTIONS.find((entry) => entry.label === label);
  if (media) return { type: FNATIC_BUTTON_ACTION.media, params: [media.value] };
  return null;
}

/** Builds a 64-byte request. Bytes 1 and 2 are unused by simple commands. */
export function fnaticRequest(
  command: number,
  profile = 0,
  subcommand = 0,
  payload: readonly number[] = [],
): Uint8Array<ArrayBuffer> {
  const report = new Uint8Array(FNATIC_REPORT_LENGTH);
  report[0] = command;
  report[1] = profile;
  report[2] = subcommand;
  report.set(payload.slice(0, FNATIC_REPORT_LENGTH - 3), 3);
  return report;
}

/** A reply belongs to a request when its first byte matches; parameter replies also echo the profile and sub-command. */
export function fnaticResponseMatches(response: Uint8Array, request: Uint8Array): boolean {
  if (response.length < 3 || request.length < 3) return false;
  if (response[0] !== request[0]) return false;
  if (request[0] === FNATIC_COMMAND.readParameter) {
    return response[1] === request[1] && response[2] === request[2];
  }
  return true;
}

export function fnaticEncodeActiveProfile(profile: number): Uint8Array<ArrayBuffer> {
  return fnaticRequest(FNATIC_COMMAND.setActiveProfile, profile);
}

export function fnaticEncodeSensor(profile: number, sensor: FnaticBoltSensor): Uint8Array<ArrayBuffer> {
  return fnaticRequest(FNATIC_COMMAND.writeParameter, profile, FNATIC_PARAMETER.sensor, [
    sensor.cpiX & 0xff,
    (sensor.cpiX >> 8) & 0xff,
    sensor.cpiY & 0xff,
    (sensor.cpiY >> 8) & 0xff,
    sensor.liftOff,
    sensor.angleSnapping ? 1 : 0,
    sensor.sleepMinutes,
    sensor.debounceMs,
    sensor.reportRateHz & 0xff,
    (sensor.reportRateHz >> 8) & 0xff,
  ]);
}

export function fnaticEncodeBacklight(
  profile: number,
  backlight: FnaticBoltBacklight,
): Uint8Array<ArrayBuffer> {
  const [r, g, b] = fnaticParseColor(backlight.color) ?? [0xff, 0xff, 0xff];
  return fnaticRequest(FNATIC_COMMAND.writeParameter, profile, FNATIC_PARAMETER.backlight, [
    backlight.type,
    r,
    g,
    b,
    backlight.speed,
  ]);
}

export function fnaticEncodeBrightness(profile: number, brightnessIndex: number): Uint8Array<ArrayBuffer> {
  return fnaticRequest(FNATIC_COMMAND.writeParameter, profile, FNATIC_PARAMETER.brightness, [
    brightnessIndex,
  ]);
}

/**
 * `0x03` reply: `03 <patch> <major> <BCD minor>`. The dongle firmware that OP
 * logs as `[0, 81, 5]` reads `03 05 00 81`, so the minor is packed BCD.
 */
export function fnaticParseFirmware(response: Uint8Array): string | null {
  if (response.length < 4 || response[0] !== FNATIC_COMMAND.firmware) return null;
  const patch = response[1]!;
  const major = response[2]!;
  const minor = fnaticBcd(response[3]!);
  return `${major}.${minor}.${patch}`;
}

export function fnaticParseBattery(response: Uint8Array): number | null {
  if (response.length < 2 || response[0] !== FNATIC_COMMAND.battery) return null;
  const percent = response[1]!;
  return percent <= 100 ? percent : null;
}

export function fnaticParseWirelessConnected(response: Uint8Array): boolean | null {
  if (response.length < 2 || response[0] !== FNATIC_COMMAND.wireless) return null;
  return response[1] === 1;
}

export function fnaticParseActiveProfile(response: Uint8Array): number | null {
  if (response.length < 2 || response[0] !== FNATIC_COMMAND.activeProfile) return null;
  const profile = response[1]!;
  return profile < FNATIC_PROFILE_COUNT ? profile : null;
}

export function fnaticParseSensor(response: Uint8Array): FnaticBoltSensor | null {
  if (
    response.length < 13
    || response[0] !== FNATIC_COMMAND.readParameter
    || response[2] !== FNATIC_PARAMETER.sensor
  ) {
    return null;
  }
  return {
    cpiX: response[3]! | (response[4]! << 8),
    cpiY: response[5]! | (response[6]! << 8),
    liftOff: response[7]!,
    angleSnapping: response[8] === 1,
    sleepMinutes: response[9]!,
    debounceMs: response[10]!,
    reportRateHz: response[11]! | (response[12]! << 8),
  };
}

export function fnaticParseBacklight(response: Uint8Array): FnaticBoltBacklight | null {
  if (
    response.length < 8
    || response[0] !== FNATIC_COMMAND.readParameter
    || response[2] !== FNATIC_PARAMETER.backlight
  ) {
    return null;
  }
  return {
    type: response[3]!,
    color: fnaticFormatColor(response[4]!, response[5]!, response[6]!),
    speed: response[7]!,
  };
}

/** `07 pp 02` reply byte 3 is 0–4, matching OP's brightness slider. */
export function fnaticParseBrightnessIndex(response: Uint8Array): number | null {
  if (
    response.length < 4
    || response[0] !== FNATIC_COMMAND.readParameter
    || response[2] !== FNATIC_PARAMETER.brightness
  ) {
    return null;
  }
  const value = response[3]!;
  return value < FNATIC_BRIGHTNESS_PERCENT.length ? value : null;
}

export function fnaticLightingTypeForMode(mode: string): number | null {
  return FNATIC_LIGHTING_MODES.find((entry) => entry.mode === mode)?.type ?? null;
}

export function fnaticLightingModeForType(type: number): FnaticLightingMode | null {
  return FNATIC_LIGHTING_MODES.find((entry) => entry.type === type)?.mode ?? null;
}

/** "#rrggbb" to bytes, or null for anything else. */
export function fnaticParseColor(color: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!match) return null;
  return [Number.parseInt(match[1]!, 16), Number.parseInt(match[2]!, 16), Number.parseInt(match[3]!, 16)];
}

export function fnaticFormatColor(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

/** 0–100 to OP's 0–4 brightness slider, choosing the nearest level. */
export function fnaticBrightnessIndex(percent: number | null | undefined): number {
  if (percent === null || percent === undefined) return 2;
  return Math.max(0, Math.min(4, Math.round(percent / 25)));
}

export function fnaticBrightnessPercent(index: number): number | null {
  return FNATIC_BRIGHTNESS_PERCENT[index] ?? null;
}

/**
 * 50-DPI steps need cable firmware >= 1.6.113 or dongle firmware >= 0.81.3.
 * Fall back to 100 when the version is unknown.
 */
export function fnaticDpiStep(firmware: string | null, wireless: boolean): number {
  if (!firmware) return 100;
  const parts = firmware.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) return 100;
  const [major, minor, patch] = parts as [number, number, number];
  if (wireless) return minor > 81 || (minor === 81 && patch >= 3) ? 50 : 100;
  return major > 1 || (major === 1 && minor > 6) || (major === 1 && minor === 6 && patch >= 113)
    ? 50
    : 100;
}

function fnaticBcd(value: number): number {
  return ((value >> 4) & 0x0f) * 10 + (value & 0x0f);
}
