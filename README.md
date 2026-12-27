# homebridge-diffuser-spray

A HomeKit momentary switch for the **Xiaomi Smart Scent Diffuser**
(`xiaomi.diffuser.xw2iv`, sold as MJXFJ03XW). Turning the switch on makes the
diffuser spray once, over Bluetooth, then the switch turns itself back off.

It talks to the unit directly over BLE from the Homebridge host, using the
MIoT BLE Spec-v2 login. No Xiaomi gateway, no cloud at run time.

## What it does on a press

1. Connect to the diffuser and log in with the key file.
2. Read the current power state and the spray length.
3. If it is off: switch it on, wait two seconds.
4. Fire the quick-spray action (siid 4, aiid 1).
5. Wait for the spray to finish.
6. If it was off at the start, switch it back off.

If the diffuser was already on, it only fires the action and leaves the power
alone. A minimum gap between presses is enforced, so a busy room does not
become a scent fog. The gap is stored in a timestamp file, so it survives a
Homebridge restart.

Typical press to scent: about 20 seconds, most of it the Bluetooth login.

## Requirements

- A Xiaomi Smart Scent Diffuser, reachable by Bluetooth from the Homebridge host.
- The 32-byte `gatt_ltmk` login key for that unit, saved to a file. It comes
  from your own Xiaomi account; see the project that produced it:
  https://github.com/truclk/ha-xiaomi-smart-scent-diffuser (`tools/get_ltmk.py`).
- A Python 3 with `bleak` and `cryptography` installed. A virtual environment
  works well: `python3 -m venv venv && ./venv/bin/pip install bleak cryptography`.
- Homebridge 1.6 or newer. Tested on Homebridge with Node 22 and newer.

The key is read from the file at run time. It is never part of the config and
never goes into the plugin directory.

## Install

```bash
cd /var/lib/homebridge
npm install --no-fund --no-audit "github:KelixAU/homebridge-diffuser-spray"
```

Restart Homebridge, then add the platform block below to the config, either in
the Homebridge UI's settings page or by hand.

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
      "minGapMinutes": 5,
      "spraySeconds": 0
    }
  ]
}
```

| Key | Default | Meaning |
| --- | --- | --- |
| `name` | Diffuser Spray | Switch name in HomeKit |
| `address` | AA:BB:CC:DD:EE:FF | The diffuser's Bluetooth address |
| `pythonPath` | /home/homebridge/diffuser-key/venv/bin/python | Python with bleak and cryptography |
| `keyFile` | /home/homebridge/.config/xiaomi-diffuser/ltmk.txt | Login key, read at run time |
| `stateFile` | /home/homebridge/.config/xiaomi-diffuser/last-spray.json | Last-spray timestamp |
| `minGapMinutes` | 5 | Minimum gap between sprays, 0 disables it |
| `spraySeconds` | 0 | 0 uses the length the diffuser reports |
| `timeoutSeconds` | 120 | Kill the worker if it takes longer |

## Using it

Add the switch to a HomeKit automation as the action: any motion sensor,
door sensor or scene can turn it on, and the minimum gap protects against
repeats. You can also press it by hand in the Home app.

## Notes and limits

- The diffuser accepts **one** Bluetooth connection at a time. While a press is
  running, the Mi Home app on a phone cannot reach it. Outside a press nothing
  is held, so Mi Home works normally.
- Its timed spray keeps running while the unit is on. This plugin does not and
  cannot turn that off; it only adds single doses on demand.
- The unit's spray interval has three values only, 10, 15 and 20 minutes.

## Licence

MIT. `python/miot_ble_specv2.py` and `python/channel.py` come from
[clairefiorettiythzr6802-eng/xiaomi-diffuser-ble](https://github.com/clairefiorettiythzr6802-eng/xiaomi-diffuser-ble)
(MIT) and are unmodified. See NOTICE.
