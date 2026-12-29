# Changelog

Newest first. One entry per version, and every version gets a tagged GitHub
release with these notes.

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
