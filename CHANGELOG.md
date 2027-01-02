# Changelog

Newest first. One entry per version, and every version gets a tagged GitHub
release with these notes.

## 1.1.1 - 2027-01-02

The Homebridge UI's Donate button now has somewhere to go.

- A `funding` field in `package.json`, pointing at the Bitcoin address published in the DPIShield README. The plugin is Certified by Homebridge, so the UI shows the Donate button beside it, and the address opens at mempool.space where it can be copied or scanned.
- Nothing else changed: the spray sequence, the auto timer, the battery reading and the single Auto switch are as they were in 1.1.0.

## 1.1.0 - 2026-12-29

One switch instead of two, so the tile shows the Auto state instead of a summary.

- **The manual Spray switch is gone.** The accessory now holds the Auto switch
  and the battery. The Home app draws one tile per accessory, and with two
  switches it summarised them as "1 On · 1 Off" whatever the plugin did, so the
  tile never said whether auto spray was running. 1.0.0 tried marking Auto as the
  accessory's primary service, which is a hint Home ignores for two switches of
  the same kind, so the second switch had to go.
- Upgrading removes the old Spray service from the cached accessory on the first
  publish, so HomeKit does not keep a ghost switch in its database. Any automation
  that targeted the Spray switch no longer has anything to point at; Auto is
  untouched, same accessory, same switch.
- Turning Auto on still sprays immediately, then every `autoIntervalMinutes`. A
  one-off spray is a terminal command now: `python/spray.py` without
  `--battery-only`. The README has the exact line.
- The spray sequence, the minimum gap, the auto timer and the battery reading are
  all unchanged.

## 1.0.0 - 2026-12-29

The diffuser's battery level in HomeKit, and the version number says what the
plugin is: certified by Homebridge, and doing the whole job it set out to do.

- **Battery level and charging state.** The diffuser reports both over the same
  Bluetooth connection the plugin already opens, so a spray now costs nothing
  extra: the state read it does before spraying asks for the battery at the same
  time. Level and charge state go into a Battery service on the existing
  accessory, with a low-battery alert at 20% or below. HomeKit shows this in the
  accessory's details rather than as a tile of its own.
- **A refresh on its own, every 6 hours by default.** `batteryPollHours` sets how
  often the plugin opens its own short session just to read the battery; `0`
  turns the timer off so the level only moves when the diffuser sprays. Each
  check is a real Bluetooth session of about 20 seconds, and the diffuser takes
  one connection at a time, so the timer is deliberately unhurried.
- **The last reading survives a restart**, in `batteryStateFile`, so the level is
  there immediately instead of reading 0% until the next spray. If there has
  never been a reading, the Battery service is not published at all: a service
  with no value would claim 0% and raise a low battery that is not true.
- **The Auto tile now matches the timer.** `publish()` sets the Auto switch from
  the saved state file. Before this, HomeKit remembered the tile's last value
  while the plugin decided from the file, so after a restart the tile could read
  on with nothing running. That was the cause of a "why is it not spraying"
  report on 29 December: no spray lines in the log, and no timer to spray.
- **A repeated On no longer restarts the Auto timer.** The Home app can send the
  same On several times in one second (it did on 29 December: four
  "Auto spray on, every 15 minutes." lines at 11:44:02). Each one re-entered
  `startAuto()`, which cleared the timer and started a fresh 15-minute interval,
  so every repeat pushed the next spray further out and fired a throwaway spray
  attempt that the busy check then skipped. `startAuto()` now returns early when
  Auto is already on with a timer running.
- **The tile follows Auto.** The Auto switch is now the accessory's primary
  service, so the Home app's tile for the diffuser shows the auto-spray state
  rather than choosing between two switches on its own. HomeKit draws one tile
  per accessory and follows the service marked primary; HAP stores that flag in
  its cached accessory database. Spray is still inside the tile. A stale "on"
  left in HomeKit's cache for the Spray button is cleared when the plugin starts,
  since Spray is a button and is never on at rest.
- `python/spray.py` gains `--battery-only`: connect, read the two battery
  properties, print them, exit. No spray, no minimum-gap check, no state file.
  Every run prints the reading as a machine-readable last line either way.
- No change to the spray sequence itself.

## 0.2.5 - 2026-12-29

The README now carries the Homebridge certification badge. No code changes.

- A "Certified by Homebridge" badge at the top of the README. Homebridge certified the plugin on 29 December 2026, and the badge always shows the result of the newest version.

## 0.2.4 - 2026-12-28

The published package no longer carries Python bytecode caches.

- 0.2.3 was published from a working copy that had `python/__pycache__` on disk, and the `files`
  entry for the whole `python` folder swept three `.pyc` files into the package. Homebridge's
  checks flagged them. The `files` list now names the four Python files individually, so nothing
  else in that folder can be published, and the bytecode was never in the repository itself.
- No change to how a spray works.

## 0.2.3 - 2026-12-28

Prepared for Homebridge's automated plugin checks. No behaviour changes.

- Added the `supports-hap` keyword, which the checks require alongside `homebridge-plugin`.

## 0.2.2 - 2026-12-28

First version published to npm. Packaging for other people's installs, no change
to how a spray works.

- The device address is now required in the config, with no default. Earlier
  versions defaulted to the address of the unit this was built on, which was
  wrong for everybody else. The plugin now logs a clear error and does not
  publish the accessory if `address` is missing, and warns if the value does not
  look like a Bluetooth address.
- `python/spray.py` takes `--address` as a required argument instead of
  defaulting to that same address.
- README leads with the thing that makes this plugin worth having: no Xiaomi
gateway or hub, just Bluetooth on the machine running Homebridge. It covers the
model numbers (`MJXFJ03XW`, `BHR9290GL`, `xiaomi.diffuser.xw2iv`), which variants
are untested, the key step written out for someone who has not done it before,
the gateway alternative, and troubleshooting.
- Added `CHANGELOG.md`, `RELEASING.md`, `python/requirements.txt` and the publish
  workflow.
- `package.json` gains the repository, bugs, homepage and author fields so npm
  links back to the source.

## 0.2.1 - 2026-12-28

- The switch handlers answer HomeKit straight away and do the Bluetooth work in
  the background. Stops Homebridge logging "slow to respond" for the tiles.

## 0.2.0 - 2026-12-27

- Added the **Auto** switch: sprays on demand every `autoIntervalMinutes` while
  it is on, and remembers whether it was on across a restart.

## 0.1.0 - 2026-12-27

- First version. **Spray** switch, MIoT BLE Spec-v2 login over a direct
  Bluetooth connection, the on, spray, off sequence, and the minimum gap
  between sprays.
