# Fnatic Bolt

Captured from Fnatic OP 2.0.31 running under Wine, using Linux `usbmon`, then
replayed against the receiver with hidraw. The Bolt stores settings in onboard
flash.

## Transport

- Receiver `2f0e:0203`; USB cable `2f0e:0204`.
- Interface 1, vendor usage page `0x00FF`, usage `0x0001`.
- 64-byte reports with no report ID.
- Requests: endpoint `0x02`; responses: endpoint `0x82`, delivered as
  WebHID `inputreport` events.
- Byte 0 is the command, byte 1 the profile for parameter commands, byte 2 the
  sub-command. There is no checksum.
- The descriptor's `06 ff 00` is little-endian data, so the page is `0x00FF`.
  The `0xFF00` collection on the same composite device is a separate 24-bit
  input-only collection and cannot carry commands.

## Reads

| Command | Reply | Meaning |
|---|---|---|
| `03 00 …` | `03 05 00 81 …` | firmware `0.<BCD 0x81>.<patch 0x05>` = `0.81.5` |
| `11 00 …` | `11 01 …` | `01` when the receiver's link is up |
| `0c 00 …` | `0c 24 …` | battery percent (`0x24` = 36); the cable reports the charging level |
| `01 00 …` | `01 pp …` | active profile, 0-based |
| `07 pp 05 …` | `07 pp 05 …` | sensor block |
| `07 pp 01 …` | `07 pp 01 …` | backlight |
| `07 pp 02 …` | `07 pp 02 vv …` | brightness, 0–4 |

The sensor reply after the echoed `07 pp 05` is:

```text
CPIX LE16, CPIY LE16, lod, angleSnap, sleepMinutes, debounceMs, reportRate LE16
```

The backlight reply after the echoed `07 pp 01` is:

```text
type, R, G, B, speed
```

Effect types: 1 solid, 2 breath, 3 fade, 4 heartbeat, 5 reactive.

## Writes

Writes use command `08` with the same payload layout. The device does not
acknowledge a write, so the driver reads the value back.

| Command | Meaning |
|---|---|
| `08 pp 05 <sensor>` | sensor block |
| `08 pp 01 <type> <r> <g> <b> <speed>` | backlight |
| `08 pp 02 <0–4>` | brightness |
| `02 pp` | activate profile `pp` |

OP sends `02 pp` after a sensor write. The captured DPI change and the
solid-red lighting change are reproduced by the unit tests.

DPI is 100–19,000. 50-step values need cable firmware >= 1.6.113 or dongle
firmware >= 0.81.3; older firmware uses 100 steps.

## Buttons

Six slots, each read with `07 pp <sub>` and written with
`08 pp <sub> <type> <params…>`.

| Button | Subcommand | Default bit |
|---|---|---|
| Left | `0x0b` | `0x01` |
| Right | `0x0c` | `0x02` |
| Middle | `0x0d` | `0x04` |
| Forward | `0x0e` | `0x08` |
| Backward | `0x0f` | `0x10` |
| DPI | `0x10` | `0x20` |

Action types and parameters:

| Type | Meaning | Parameters |
|---|---|---|
| 1 | Default | one byte, the slot's default bit |
| 4 | Remap mouse button | one byte: 1 Left, 2 Right, 3 Middle, 4 Forward, 5 Backward, 6 DPI |
| 3 | Media remap | one byte: 1 Play/Pause, 2 Stop, 3 Previous, 4 Next, 5 Mute, 6 Volume+, 7 Volume− |
| 2 | Key combo | three bytes: USB HID usages, e.g. `0xE0` L-Ctrl, `0x06` C, `0x00` empty |

A default read is `01 <bit>`; a remap reads `04 <target>`; media reads
`03 <code>`; a combo reads `02 <k1> <k2> <k3>`. Writes apply to the active
profile, and OP does not send `02 pp` after a button write.

Verified on hardware: profile 0 Forward read `01 08`; writing `04 05` read
back `04 05`; writing `01 08` restored `01 08`.

## Verified

- All reads return the captured frames.
- Writing the current sensor/backlight/brightness bytes back reads back
  unchanged.
- Writing DPI 800 applies (read back 800); DPI 1200 restores it.
- Writes work over the 2.4 GHz receiver.
- Button remap and default restore round-trip on profile 0 Forward.
- With both interfaces connected, the cable (`0204`) reported 74%, then 77%,
  while charging; the receiver (`0203`) reported 0% with its link down.

## Unknowns

- Wired-mode writes are not captured. The cable does report the charging
  level; the receiver reports the wireless level.
- The lighting speed slider direction is not verified against OP's inverted
  UI value.
- Only the solid effect was captured end to end. Effects 2–5 use the same
  five-byte payload in this codec, but their type values come from OP's static
  handler table and their per-effect parameters were not captured.
- DPI was changed on hardware. Polling, LOD, angle snap, sleep and debounce
  share the same sensor block but were not individually changed on hardware.
- Profile switching (`02 pp`) is capture-backed, not replayed on hardware.
- Key combos are decoded and preserved, but the generic OpenMouse remapper is
  a single select, so it cannot compose a new three-key combo. A curated list
  or a custom editor is needed to add new combos.
- Firmware update, receiver pairing and charging state are not implemented.
