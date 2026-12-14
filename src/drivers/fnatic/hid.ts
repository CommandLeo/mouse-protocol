import type { MouseLighting, MouseStatus } from "../mouse-types.ts";
import {
  FNATIC_BRIGHTNESS_PERCENT,
  FNATIC_BUTTON_ACTION,
  FNATIC_BUTTON_OPTIONS,
  FNATIC_BUTTONS,
  FNATIC_COMMAND,
  FNATIC_DEBOUNCE_MAX,
  FNATIC_DEBOUNCE_MIN,
  FNATIC_DPI_MAX,
  FNATIC_DPI_MIN,
  FNATIC_LIGHT_SPEEDS,
  FNATIC_LIGHTING_MODES,
  FNATIC_PARAMETER,
  FNATIC_POLLING_RATES,
  FNATIC_PRODUCT_ID_RECEIVER,
  FNATIC_PRODUCT_ID_WIRED,
  FNATIC_PROFILE_COUNT,
  FNATIC_REPORT_ID,
  FNATIC_REPORT_LENGTH,
  FNATIC_SLEEP_MAX,
  FNATIC_SLEEP_MIN,
  FNATIC_USAGE,
  FNATIC_USAGE_PAGE,
  FNATIC_VENDOR_ID,
  fnaticBrightnessIndex,
  fnaticBrightnessPercent,
  fnaticButtonActionForLabel,
  fnaticButtonActionLabel,
  fnaticDpiStep,
  fnaticEncodeActiveProfile,
  fnaticEncodeBacklight,
  fnaticEncodeBrightness,
  fnaticEncodeButton,
  fnaticEncodeSensor,
  fnaticFormatColor,
  fnaticLightingModeForType,
  fnaticLightingTypeForMode,
  fnaticParseActiveProfile,
  fnaticParseBacklight,
  fnaticParseBattery,
  fnaticParseBrightnessIndex,
  fnaticParseButton,
  fnaticParseColor,
  fnaticParseFirmware,
  fnaticParseSensor,
  fnaticParseWirelessConnected,
  fnaticRequest,
  fnaticResponseMatches,
  type FnaticBoltBacklight,
  type FnaticBoltSensor,
  type FnaticButton,
  type FnaticButtonAction,
} from "../../fnatic/index.ts";

const RESPONSE_TIMEOUT_MS = 500;
const READ_RETRY_DELAY_MS = 50;
const SENSOR_READ_ATTEMPTS = 4;
const ACTIVATION_DELAY_MS = 30;

const LIGHTING_MODES = FNATIC_LIGHTING_MODES.map((entry) => entry.mode);

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function reportLength(report: HIDReportInfo): number {
  return report.items.reduce((total, item) => total + item.reportSize * item.reportCount, 0) / 8;
}

function hasVendorCollection(collections: readonly HIDCollectionInfo[]): boolean {
  return collections.some((collection) =>
    (collection.usagePage === FNATIC_USAGE_PAGE
      && collection.usage === FNATIC_USAGE
      && collection.inputReports.some((report) => report.reportId === FNATIC_REPORT_ID && isReportLength(report))
      && collection.outputReports.some((report) => report.reportId === FNATIC_REPORT_ID && isReportLength(report)))
    || hasVendorCollection(collection.children));
}

/** Empty item lists are accepted; a populated one must describe the 64-byte report. */
function isReportLength(report: HIDReportInfo): boolean {
  const length = reportLength(report);
  return length === 0 || length === FNATIC_REPORT_LENGTH;
}

export class FnaticBoltHidClient {
  readonly device: HIDDevice;
  private queue: Promise<unknown> = Promise.resolve();
  private dpiStep = 100;

  constructor(device: HIDDevice) {
    this.device = device;
  }

  static isSupported(device: HIDDevice): boolean {
    if (device.vendorId !== FNATIC_VENDOR_ID) return false;
    if (device.productId !== FNATIC_PRODUCT_ID_RECEIVER && device.productId !== FNATIC_PRODUCT_ID_WIRED) return false;
    return hasVendorCollection(device.collections);
  }

  get isWireless(): boolean {
    return this.device.productId === FNATIC_PRODUCT_ID_RECEIVER;
  }

  getDpiOptions(): number[] {
    const options: number[] = [];
    for (let dpi = FNATIC_DPI_MIN; dpi <= FNATIC_DPI_MAX; dpi += this.dpiStep) options.push(dpi);
    return options;
  }

  /** The generic sleep card works in seconds; the wire stores minutes. */
  getSleepOptions(): number[] {
    return Array.from(
      { length: FNATIC_SLEEP_MAX - FNATIC_SLEEP_MIN + 1 },
      (_, index) => (FNATIC_SLEEP_MIN + index) * 60,
    );
  }

  getDebounceOptions(): number[] {
    return Array.from({ length: FNATIC_DEBOUNCE_MAX - FNATIC_DEBOUNCE_MIN + 1 }, (_, index) => FNATIC_DEBOUNCE_MIN + index);
  }

  async open(): Promise<void> {
    if (!this.device.opened) await this.device.open();
  }

  async close(): Promise<void> {
    if (this.device.opened) await this.device.close();
  }

  async readStatus(): Promise<MouseStatus> {
    return this.run(async () => {
      await this.open();
      return this.readStatusInner();
    });
  }

  /** Writes the active profile's sensor block, then re-activates the profile as OP does. */
  setDpi(dpi: number, dpiY = dpi): Promise<number> {
    this.requireDpi(dpi);
    this.requireDpi(dpiY);
    return this.applySensor({ cpiX: dpi, cpiY: dpiY }, (sensor) => sensor.cpiX, "DPI");
  }

  setPollingRate(rate: number): Promise<number> {
    if (!FNATIC_POLLING_RATES.includes(rate)) {
      throw new Error(`The Bolt offers ${FNATIC_POLLING_RATES.join(", ")} Hz.`);
    }
    return this.applySensor({ reportRateHz: rate }, (sensor) => sensor.reportRateHz, "polling rate");
  }

  setLiftOffDistance(value: NonNullable<MouseStatus["liftOffDistance"]>): Promise<NonNullable<MouseStatus["liftOffDistance"]>> {
    const level = value === "Low" ? 1 : value === "High" ? 2 : null;
    if (level === null) throw new Error("The Bolt offers 1 mm and 2 mm lift-off only.");
    return this.applySensor({ liftOff: level }, () => value, "lift-off");
  }

  setAngleSnapping(enabled: boolean): Promise<boolean> {
    return this.applySensor({ angleSnapping: enabled }, (sensor) => sensor.angleSnapping, "angle snapping");
  }

  setDebounceTime(value: number): Promise<number> {
    if (!Number.isInteger(value) || value < FNATIC_DEBOUNCE_MIN || value > FNATIC_DEBOUNCE_MAX) {
      throw new Error(`The Bolt debounce is ${FNATIC_DEBOUNCE_MIN}–${FNATIC_DEBOUNCE_MAX} ms.`);
    }
    return this.applySensor({ debounceMs: value }, (sensor) => sensor.debounceMs, "debounce");
  }

  /** `value` is seconds, as the shared sleep card expects; the wire stores minutes. */
  setSleepTimeout(value: number): Promise<number> {
    const minutes = value / 60;
    if (
      !Number.isInteger(minutes)
      || minutes < FNATIC_SLEEP_MIN
      || minutes > FNATIC_SLEEP_MAX
    ) {
      throw new Error(`The Bolt sleep timeout is ${FNATIC_SLEEP_MIN * 60}–${FNATIC_SLEEP_MAX * 60} seconds.`);
    }
    return this.applySensor({ sleepMinutes: minutes }, (sensor) => sensor.sleepMinutes * 60, "sleep timeout");
  }

  /** `profile` is 1-based, matching the shared profile selector. */
  async setProfile(profile: number): Promise<number> {
    const index = profile - 1;
    if (!Number.isInteger(index) || index < 0 || index >= FNATIC_PROFILE_COUNT) {
      throw new Error(`The Bolt has ${FNATIC_PROFILE_COUNT} profiles.`);
    }
    return this.run(async () => {
      await this.open();
      await this.writeReport(fnaticEncodeActiveProfile(index));
      await delay(ACTIVATION_DELAY_MS);
      const confirmed = await this.readActiveProfile();
      if (confirmed !== index) throw new Error("The Bolt did not switch to the new profile.");
      return profile;
    });
  }

  async setLighting(lighting: MouseLighting): Promise<MouseLighting> {
    if (!lighting.mode) throw new Error("Pick a lighting effect first.");
    const type = fnaticLightingTypeForMode(lighting.mode);
    if (type === null) throw new Error(`${lighting.mode} is not a Bolt lighting effect.`);
    const color = fnaticParseColor(lighting.color ?? "#ffffff");
    if (!color) throw new Error(`Invalid RGB colour: ${lighting.color ?? ""}`);
    const speed = Math.max(1, Math.min(10, Math.round(lighting.speed ?? 3)));
    const brightness = fnaticBrightnessIndex(lighting.brightness);
    const [r, g, b] = color;

    return this.run(async () => {
      await this.open();
      const profile = await this.requireActiveProfile();
      const next: FnaticBoltBacklight = { type, color: fnaticFormatColor(r, g, b), speed };
      await this.writeReport(fnaticEncodeBacklight(profile, next));
      await this.writeReport(fnaticEncodeBrightness(profile, brightness));
      await delay(READ_RETRY_DELAY_MS);

      for (let attempt = 0; attempt < SENSOR_READ_ATTEMPTS; attempt += 1) {
        if (attempt > 0) await delay(READ_RETRY_DELAY_MS);
        const backlight = await this.readBacklight(profile);
        const confirmedBrightness = await this.readBrightness(profile);
        if (
          backlight
          && backlight.type === type
          && backlight.color === next.color
          && backlight.speed === speed
          && confirmedBrightness === brightness
        ) {
          return this.lightingFor(backlight, confirmedBrightness);
        }
      }
      throw new Error("The Bolt did not keep the lighting change.");
    });
  }

  /** Reassigns one of the six buttons on the active profile. */
  async setButtonMapping(buttonName: string, actionLabel: string): Promise<void> {
    const button = FNATIC_BUTTONS.find((entry) => entry.name === buttonName);
    if (!button) throw new Error(`Unknown Bolt button: ${buttonName}`);
    const action = fnaticButtonActionForLabel(actionLabel, button);
    if (!action) throw new Error(`${actionLabel} is not a Bolt button action.`);

    return this.run(async () => {
      await this.open();
      const profile = await this.requireActiveProfile();
      await this.writeReport(fnaticEncodeButton(profile, button, action));
      await delay(READ_RETRY_DELAY_MS);

      for (let attempt = 0; attempt < SENSOR_READ_ATTEMPTS; attempt += 1) {
        if (attempt > 0) await delay(READ_RETRY_DELAY_MS);
        const confirmed = await this.readButton(profile, button);
        if (confirmed && sameButtonAction(confirmed, action)) return;
      }
      throw new Error(`The Bolt did not keep the ${button.name} button change.`);
    });
  }

  /** Restores the six factory button actions on the active profile. */
  async resetButtonMappings(): Promise<void> {
    return this.run(async () => {
      await this.open();
      const profile = await this.requireActiveProfile();
      for (const button of FNATIC_BUTTONS) {
        const action: FnaticButtonAction = {
          type: FNATIC_BUTTON_ACTION.default,
          params: [button.defaultBit],
        };
        await this.writeReport(fnaticEncodeButton(profile, button, action));
        await delay(READ_RETRY_DELAY_MS);
        const confirmed = await this.readButton(profile, button);
        if (!confirmed || !sameButtonAction(confirmed, action)) {
          throw new Error(`The Bolt did not reset the ${button.name} button.`);
        }
      }
    });
  }

  /**
   * Runs one operation at a time. Writes are unacknowledged, so a setter holds
   * the queue across its write and read-back; a status poll cannot slip in
   * between and read a half-applied state.
   */
  private run<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation, operation);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async readStatusInner(): Promise<MouseStatus> {
    const wireless = this.isWireless;
    const firmware = await this.readFirmware();
    this.dpiStep = fnaticDpiStep(firmware, wireless);
    const activeResponse = await this.exchange(fnaticRequest(FNATIC_COMMAND.activeProfile));
    const profile = activeResponse ? fnaticParseActiveProfile(activeResponse) ?? 0 : 0;
    const wirelessResponse = wireless ? await this.exchange(fnaticRequest(FNATIC_COMMAND.wireless)) : null;
    const linked = wirelessResponse ? fnaticParseWirelessConnected(wirelessResponse) : true;
    // The cable reports the mouse's charging level; the receiver reports the
    // wireless level and 0 while its link is down.
    const batteryResponse = wireless && !linked
      ? null
      : await this.exchange(fnaticRequest(FNATIC_COMMAND.battery));
    const batteryPercent = batteryResponse ? fnaticParseBattery(batteryResponse) : null;

    const sensor = linked ? await this.readSensor(profile) : null;
    const backlight = linked ? await this.readBacklight(profile) : null;
    const brightness = linked ? await this.readBrightness(profile) : null;
    const buttonReads = linked ? await this.readButtons(profile) : null;
    const batteryState: MouseStatus["batteryState"] = !wireless
      ? batteryPercent !== null && batteryPercent >= 100 ? "Full" : "Charging"
      : batteryPercent === null
        ? "Unknown"
        : batteryPercent >= 100
          ? "Full"
          : "Discharging";

    const base: MouseStatus = {
      brand: "Fnatic",
      name: this.device.productName || "Fnatic Bolt",
      ui: {
        family: "fnatic",
        settingsReady: sensor !== null,
        valuesVerified: sensor !== null,
        showAdvancedSection: true,
        hideSignalCard: true,
        hideMotionSync: true,
        hideRippleControl: true,
        defaultDisplayName: "Fnatic Bolt",
        statusNote: linked
          ? wireless
            ? "Settings are read and written through the 2.4 GHz receiver."
            : "Settings are read and written over the USB cable."
          : "The receiver is connected but the mouse is asleep or switched off. Move it to wake it.",
      },
      batteryPercent,
      batteryState,
      connectionType: wireless ? "Wireless" : "Wired",
      connectionDetail: wireless ? "2.4 GHz receiver" : "USB cable",
      dpi: sensor?.cpiX ?? 0,
      pollingRateHz: sensor?.reportRateHz ?? 0,
      supportedPollingRates: [...FNATIC_POLLING_RATES],
      activeProfile: profile + 1,
      profileCount: FNATIC_PROFILE_COUNT,
      liftOffDistance: sensor?.liftOff === 1 ? "Low" : sensor?.liftOff === 2 ? "High" : null,
      supportedLiftOffDistances: ["Low", "High"],
      debounceMs: sensor?.debounceMs ?? null,
      sleepTimeout: sensor ? sensor.sleepMinutes * 60 : null,
      angleSnapping: sensor?.angleSnapping ?? null,
      firmware: firmware ? [`Mouse ${firmware}`] : [],
    };
    const buttonStatus = buttonReads
      ? {
          buttonMappings: Object.fromEntries(
            buttonReads.map(({ button, action }) => [button.name, fnaticButtonActionLabel(action)]),
          ),
          buttonOptions: [...FNATIC_BUTTON_OPTIONS],
          defaultButtonMappings: Object.fromEntries(
            FNATIC_BUTTONS.map((button) => [button.name, "Default"]),
          ),
          // Keep the primary click fixed: the generic card offers no undo if a
          // left-click remap makes the mouse unusable in the browser.
          fixedButtons: ["Left"],
        }
      : {};
    return {
      ...base,
      ...buttonStatus,
      ...(backlight ? { lighting: this.lightingFor(backlight, brightness) } : {}),
    };
  }

  private async applySensor<T>(
    changes: Partial<FnaticBoltSensor>,
    pick: (sensor: FnaticBoltSensor) => T,
    what: string,
  ): Promise<T> {
    return this.run(async () => {
      await this.open();
      const profile = await this.requireActiveProfile();
      const current = await this.requireSensor(profile);
      const next = { ...current, ...changes };
      await this.writeReport(fnaticEncodeSensor(profile, next));
      await this.writeReport(fnaticEncodeActiveProfile(profile));
      await delay(READ_RETRY_DELAY_MS);

      for (let attempt = 0; attempt < SENSOR_READ_ATTEMPTS; attempt += 1) {
        if (attempt > 0) await delay(READ_RETRY_DELAY_MS);
        const sensor = await this.readSensor(profile);
        if (sensor && sensorMatches(sensor, changes)) return pick(sensor);
      }
      throw new Error(`The Bolt did not keep the ${what} change.`);
    });
  }

  private async readFirmware(): Promise<string | null> {
    const response = await this.exchange(fnaticRequest(FNATIC_COMMAND.firmware));
    return response ? fnaticParseFirmware(response) : null;
  }

  private async requireActiveProfile(): Promise<number> {
    const profile = await this.readActiveProfile();
    if (profile === null) {
      throw new Error("The Bolt did not report its active profile. Move it to wake it and try again.");
    }
    return profile;
  }

  private async readActiveProfile(): Promise<number | null> {
    const response = await this.exchange(fnaticRequest(FNATIC_COMMAND.activeProfile));
    return response ? fnaticParseActiveProfile(response) : null;
  }

  private async readSensor(profile: number): Promise<FnaticBoltSensor | null> {
    const response = await this.exchange(fnaticRequest(FNATIC_COMMAND.readParameter, profile, FNATIC_PARAMETER.sensor));
    return response ? fnaticParseSensor(response) : null;
  }

  private async requireSensor(profile: number): Promise<FnaticBoltSensor> {
    const sensor = await this.readSensor(profile);
    if (!sensor) {
      throw new Error("The Bolt did not report its sensor settings. Move it to wake it and try again.");
    }
    return sensor;
  }

  private async readBacklight(profile: number): Promise<FnaticBoltBacklight | null> {
    const response = await this.exchange(fnaticRequest(FNATIC_COMMAND.readParameter, profile, FNATIC_PARAMETER.backlight));
    return response ? fnaticParseBacklight(response) : null;
  }

  private async readBrightness(profile: number): Promise<number | null> {
    const response = await this.exchange(fnaticRequest(FNATIC_COMMAND.readParameter, profile, FNATIC_PARAMETER.brightness));
    return response ? fnaticParseBrightnessIndex(response) : null;
  }

  private async readButtons(
    profile: number,
  ): Promise<Array<{ button: FnaticButton; action: FnaticButtonAction }> | null> {
    const reads: Array<{ button: FnaticButton; action: FnaticButtonAction }> = [];
    for (const button of FNATIC_BUTTONS) {
      const action = await this.readButton(profile, button);
      if (!action) return null;
      reads.push({ button, action });
    }
    return reads;
  }

  private async readButton(profile: number, button: FnaticButton): Promise<FnaticButtonAction | null> {
    const response = await this.exchange(
      fnaticRequest(FNATIC_COMMAND.readParameter, profile, button.subcommand),
    );
    return response ? fnaticParseButton(response) : null;
  }

  private lightingFor(backlight: FnaticBoltBacklight, brightness: number | null): MouseLighting {
    return {
      zone: "Scroll wheel",
      modes: LIGHTING_MODES,
      mode: fnaticLightingModeForType(backlight.type),
      color: backlight.color,
      color2: null,
      colorModes: LIGHTING_MODES,
      dualColorModes: [],
      reactiveModes: LIGHTING_MODES,
      speeds: [...FNATIC_LIGHT_SPEEDS],
      speed: backlight.speed,
      brightness: fnaticBrightnessPercent(brightness ?? -1),
      brightnessLevels: [...FNATIC_BRIGHTNESS_PERCENT],
    };
  }

  private requireDpi(dpi: number): void {
    if (!Number.isInteger(dpi) || dpi < FNATIC_DPI_MIN || dpi > FNATIC_DPI_MAX) {
      throw new Error(`DPI must be ${FNATIC_DPI_MIN}–${FNATIC_DPI_MAX}.`);
    }
    if (dpi % this.dpiStep !== 0) {
      throw new Error(`DPI must be a multiple of ${this.dpiStep}.`);
    }
  }

  private async writeReport(report: Uint8Array<ArrayBuffer>): Promise<void> {
    await this.device.sendReport(FNATIC_REPORT_ID, report);
  }

  /** Sends one request and resolves with the matching reply, or null on timeout. */
  private exchange(request: Uint8Array<ArrayBuffer>): Promise<Uint8Array | null> {
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (value: Uint8Array | null): void => {
        if (timer !== undefined) clearTimeout(timer);
        this.device.removeEventListener("inputreport", listener);
        resolve(value);
      };
      const listener = (event: HIDInputReportEvent): void => {
        if (event.reportId !== FNATIC_REPORT_ID) return;
        const data = new Uint8Array(
          event.data.buffer.slice(event.data.byteOffset, event.data.byteOffset + event.data.byteLength),
        );
        if (fnaticResponseMatches(data, request)) finish(data);
      };
      this.device.addEventListener("inputreport", listener);
      timer = setTimeout(() => finish(null), RESPONSE_TIMEOUT_MS);
      this.device.sendReport(FNATIC_REPORT_ID, request).catch(() => finish(null));
    });
  }
}

function sensorMatches(sensor: FnaticBoltSensor, changes: Partial<FnaticBoltSensor>): boolean {
  return (Object.keys(changes) as Array<keyof FnaticBoltSensor>).every((key) => sensor[key] === changes[key]);
}

function sameButtonAction(left: FnaticButtonAction, right: FnaticButtonAction): boolean {
  return left.type === right.type
    && left.params.length === right.params.length
    && left.params.every((value, index) => value === right.params[index]);
}
