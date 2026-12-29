#!/usr/bin/env python3
"""One dose of scent from a Xiaomi Smart Scent Diffuser, over Bluetooth LE.

Default sequence: connect, log in, read the state. If the unit is off, switch it
on, fire the quick-spray action, let the spray finish, then switch it back off.
If it is already on, fire the action and leave the power alone.

--power-only skips the action and just does the power cycle, for units that
spray as they come on.

--battery-only does none of that: it connects, reads the battery level and
charging state, prints them, and exits. No spray, no gap check, no state file.

Every run also reports the battery: the state read that happens before a spray
already asks for it, so it costs nothing extra, and the last line printed is a
machine-readable reading for the Homebridge plugin to pick up.

Exit codes: 0 sprayed or read, 3 skipped because the minimum gap has not passed,
1 failed.
"""
import argparse
import asyncio
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

PROP_POWER = (2, 2)
PROP_SPRAY_TIME = (2, 3)
PROP_BATTERY = (5, 1)
PROP_CHARGING = (5, 2)
QUICK_SPRAY = (4, 1)
BOOL = 0x0001
CHARGING_TEXT = {1: "charging", 2: "not charging", 3: "not chargeable"}
DEFAULT_GAP_MIN = 5
DEFAULT_SETTLE = 2.0
EXTRA_AFTER_SPRAY = 4.0


def log(msg):
    print(msg, flush=True)


def as_int(value):
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def load_key(path):
    with open(os.path.expanduser(path), encoding="utf-8") as fh:
        raw = fh.read().strip()
    key = bytes.fromhex(raw)
    if len(key) != 32:
        raise ValueError("key file must hold 32 bytes of hex, found %d" % len(key))
    return key


def gap_remaining(state_path, gap_min):
    try:
        with open(os.path.expanduser(state_path), encoding="utf-8") as fh:
            last = float(json.load(fh).get("last", 0))
    except Exception:
        return 0.0
    return max(0.0, gap_min * 60.0 - (time.time() - last))


def remember(state_path, stamp):
    path = os.path.expanduser(state_path)
    try:
        folder = os.path.dirname(path)
        if folder:
            os.makedirs(folder, exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            json.dump({"last": stamp}, fh)
    except Exception as exc:
        log("warning: could not write the state file: %s" % exc)


def read_props(reply):
    """Turn a GetPropertyResp into {(siid, piid): value} for the ones that came back ok."""
    state = {}
    for prop in reply.get("props", []):
        if len(prop) == 5 and prop[2] == "ok":
            state[(prop[0], prop[1])] = prop[4]
    return state


async def read_state(c, props, tid=0x7801, timeout=6.0):
    reply = await c.req(c.get_pkt(tid, props), tid, 1, timeout=timeout)
    if reply is None:
        raise RuntimeError("no answer when reading the unit state")
    return read_props(reply)


def report_battery(state):
    """Print the battery reading: a line for a human, then a line to parse.

    Returns the reading as a dict, or None when the unit did not report a level.
    """
    level = as_int(state.get(PROP_BATTERY))
    charging = as_int(state.get(PROP_CHARGING))
    if level is None:
        log("battery: the unit did not report a level")
        return None
    log("battery: %d%% (%s)" % (level, CHARGING_TEXT.get(charging, "charge state unknown")))
    reading = {"level": level, "charging": charging}
    log("battery-json: %s" % json.dumps(reading))
    return reading


async def dose(c, spray_seconds=0.0, settle=DEFAULT_SETTLE, power_only=False):
    """Run one dose. Returns True if the unit accepted the spray action."""
    try:
        state = await read_state(c, [PROP_POWER, PROP_SPRAY_TIME, PROP_BATTERY, PROP_CHARGING])
    except RuntimeError:
        # A unit whose spec has no battery service may refuse the whole read.
        # The spray matters more than the reading, so ask for the two it needs.
        log("no answer to the combined read, retrying without the battery")
        state = await read_state(c, [PROP_POWER, PROP_SPRAY_TIME])
    was_on = bool(state.get(PROP_POWER))
    device_seconds = state.get(PROP_SPRAY_TIME)
    log("state: power=%s spray_time=%s" % (was_on, device_seconds))
    report_battery(state)

    if not was_on:
        log("switching on")
        await c.req(c.set_pkt(0x7802, [(2, 2, BOOL, b"\x01")]), 0x7802, 2, timeout=6.0)
        await asyncio.sleep(settle)

    accepted = False
    try:
        if power_only:
            log("power-only mode, no spray action sent")
            accepted = True
            await asyncio.sleep(float(spray_seconds or device_seconds or 4) + EXTRA_AFTER_SPRAY)
        else:
            log("firing quick spray (siid 4 aiid 1)")
            reply = await c.req(c.action_pkt(0x7803, QUICK_SPRAY[0], QUICK_SPRAY[1]), 0x7803, 3, timeout=6.0)
            raw = None if reply is None else (reply.get("raw") or "")
            log("action response: %s" % (raw or "none"))
            accepted = raw[10:].endswith("0000")
            await asyncio.sleep(float(spray_seconds or device_seconds or 4) + EXTRA_AFTER_SPRAY)
    finally:
        if not was_on:
            try:
                log("switching back off")
                await c.req(c.set_pkt(0x7804, [(2, 2, BOOL, b"\x00")]), 0x7804, 4, timeout=6.0)
                await asyncio.sleep(0.5)
            except Exception as exc:
                log("warning: could not switch back off: %s" % exc)
    return accepted


async def run(c, args):
    await c.connect()
    log("logged in")
    try:
        return await dose(c, args.spray_seconds, args.settle, args.power_only)
    finally:
        try:
            await c.close()
        except Exception:
            pass


async def run_battery(c):
    """Connect, read the battery, disconnect. Returns the reading or None."""
    await c.connect()
    log("logged in")
    try:
        return report_battery(await read_state(c, [PROP_BATTERY, PROP_CHARGING]))
    finally:
        try:
            await c.close()
        except Exception:
            pass


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--address", required=True)
    parser.add_argument("--key-file", default="~/.config/xiaomi-diffuser/ltmk.txt")
    parser.add_argument("--state-file", default="~/.config/xiaomi-diffuser/last-spray.json")
    parser.add_argument("--gap", type=float, default=DEFAULT_GAP_MIN)
    parser.add_argument("--spray-seconds", type=float, default=0.0)
    parser.add_argument("--settle", type=float, default=DEFAULT_SETTLE)
    parser.add_argument("--power-only", action="store_true")
    parser.add_argument("--battery-only", action="store_true")
    args = parser.parse_args()

    if not args.battery_only:
        wait = gap_remaining(args.state_file, args.gap)
        if wait > 0:
            log("skipped: %d of the %g minute gap left" % (round(wait / 60.0), args.gap))
            return 3

    try:
        key = load_key(args.key_file)
    except Exception as exc:
        log("FAILED: cannot read the key: %s" % exc)
        return 1

    from miot_ble_specv2 import Client

    client = Client(args.address, key)
    client.log = lambda *a, **k: None
    log("connecting to %s" % args.address)
    if args.battery_only:
        try:
            reading = asyncio.run(run_battery(client))
        except Exception as exc:
            log("FAILED: %s: %s" % (type(exc).__name__, exc))
            return 1
        return 0 if reading else 1

    try:
        accepted = asyncio.run(run(client, args))
    except Exception as exc:
        log("FAILED: %s: %s" % (type(exc).__name__, exc))
        return 1

    if accepted:
        remember(args.state_file, time.time())
        log("done: one dose")
        return 0
    log("the unit did not accept the spray action")
    return 1


if __name__ == "__main__":
    sys.exit(main())
