# homebridge-diffuser-spray

HomeKit controls for the **Xiaomi Smart Scent Diffuser** (`xiaomi.diffuser.xw2iv`,
sold as MJXFJ03XW). Two switches:

- **Spray**: turning it on makes the diffuser spray once, then the switch turns
  itself back off.
- **Auto**: while it is on, the diffuser sprays once every few minutes. This is
  the one to drive from a presence or motion sensor, so the unit only scents a
  room while someone is in it.

It talks to the unit directly over Bluetooth from the Homebridge host, using the
MIoT BLE Spec-v2 login. No Xiaomi gateway, no cloud at run time.

## What a spray does

1. Connect to the diffuser and log in with the key file.
2. Read the current power state and the spray length.
3. If it is off: switch it on, wait two seconds.
4. Fire the quick-spray action (siid 4, aiid 1).
5. Wait for the spray to finish.
6. If it was off at the start, switch it back off.

If the diffuser was already on, it only fires the action and leaves the power
alone. A minimum gap between sprays is enforced in the worker with a timestamp
file, so it survives a Homebridge restart and a manual press cannot double up
with an Auto spray.

Typical press to scent: about 20 seconds, most of it the Bluetooth login.

## The Auto switch

Turn it on and the plugin sprays immediately, then again every
`autoIntervalMinutes` while it stays on. Turn it off and the timer stops. Its
state is remembered in a file, so it comes back on after a Homebridge restart.

The intended automations:

- Presence or motion detected, turn **Auto** on.
- No presence for a while, turn **Auto** off.

The unit's own timed spray is separate and keeps running whenever the unit is
switched on. This plugin cannot turn that off. What it gives you is on-demand
dosing plus an occupancy-driven cadence.

## Requirements

- A Xiaomi Smart Scent Diffuser, reachable by Bluetooth from the Homebridge host.
- The 32-byte `gatt_ltmk` login key for that unit, saved to a file. It comes
  from your own Xiaomi account; see the project that produced it:
  https://github.com/truclk/ha-xiaomi-smart-scent-diffuser (`tools/get_ltmk.py`).
- A Python 3 with `bleak` and `cryptography`. A virtual environment works well:
  `python3 -m venv venv && ./venv/bin/pip install bleak cryptography`.
- Homebridge 1.6 or newer.

The key is read from the file at run time. It is never part of the config and
never goes into the plugin directory.

## Install

```bash
cd /var/lib/homebridge
npm install --no-fund --no-audit "github:KelixAU/homebridge-diffuser-spray"
```

Restart Homebridge, then add the platform block below to the config.

## Config

```json
{
  "platforms": [
    {
      "platform": "DiffuserSpray",
      "name": "Diffuser Spray",
      "address": "AA:BB:CC:DD:EE:FF",
      "pythonPath": "/home/homebridge/diffuser-key/venv/bin/python",
      "keyFile": "/home/homebridge/.config/xiaomi-diffuser/ltmk.txt",
      "stateFile": "/home/homebridge/.config/xiaomi-diffuser/last-spray.json",
      "autoStateFile": "/home/homebridge/.config/xiaomi-diffuser/auto.json",
      "minGapMinutes": 5,
      "autoIntervalMinutes": 5
    }
  ]
}
```

| Key | Default | Meaning |
| --- | --- | --- |
| `name` | Diffuser Spray | Base name; Auto becomes "Diffuser Spray Auto" |
| `address` | AA:BB:CC:DD:EE:FF | The diffuser's Bluetooth address |
| `pythonPath` | /home/homebridge/diffuser-key/venv/bin/python | Python with bleak and cryptography |
| `keyFile` | /home/homebridge/.config/xiaomi-diffuser/ltmk.txt | Login key, read at run time |
| `stateFile` | /home/homebridge/.config/xiaomi-diffuser/last-spray.json | Last-spray timestamp |
| `autoStateFile` | /home/homebridge/.config/xiaomi-diffuser/auto.json | Auto on or off, across restarts |
| `minGapMinutes` | 5 | Minimum gap between any two sprays |
| `autoIntervalMinutes` | same as gap | How often Auto sprays |
| `spraySeconds` | 0 | 0 uses the length the diffuser reports |
| `timeoutSeconds` | 120 | Kill the worker if it takes longer |
| `powerOnly` | false | Only for units that spray on power-up |

## Notes and limits

- HomeKit gets its answer immediately when a switch is flipped; the Bluetooth
  work carries on in the background. That is deliberate, so Homebridge does not
  log "slow to respond" warnings for the tile.
- The diffuser accepts **one** Bluetooth connection at a time. While a spray is
  running, the Mi Home app on a phone cannot reach it. Outside a spray nothing
  is held.
- Its timed spray keeps running while the unit is on, at 10, 15 or 20 minutes.
  There is no way to switch that off; the unit clamps any other interval back to
  20.
- With Auto at 5 minutes, expect a spray every 5 minutes while a room is
  occupied, which is a lot of scent. 10 or 15 is gentler.

## Licence

MIT. `python/miot_ble_specv2.py` and `python/channel.py` come from
[clairefiorettiythzr6802-eng/xiaomi-diffuser-ble](https://github.com/clairefiorettiythzr6802-eng/xiaomi-diffuser-ble)
(MIT) and are unmodified. See NOTICE.
