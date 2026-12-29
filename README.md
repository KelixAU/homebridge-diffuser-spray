# homebridge-diffuser-spray

[![certified-by-homebridge](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/homebridge/plugins/latest/assets/badges/homebridge-diffuser-spray.json&style=flat&logo=homebridge&logoColor=white&label=)](https://github.com/homebridge/plugins/wiki/Certified-by-Homebridge)

**No Xiaomi gateway. No hub.** If the machine running Homebridge has Bluetooth,
this plugin talks straight to the Xiaomi Smart Scent Diffuser. Nothing in the
middle.

## Why this plugin

- **No hub and no cloud account.** The diffuser is reached over Bluetooth from the
  machine running Homebridge, which is the thing Mi Home needs a Xiaomi gateway
  for.
- **Real HomeKit automations and triggers.** Presence, a scene, a schedule, a
  motion sensor: anything HomeKit can trigger turns the diffuser on and off.
- **Status where you already look.** Whether it is running, and its battery level,
  sit in the Home app beside everything else instead of in a separate app.

Xiaomi's own app, and the other Homebridge plugin for this diffuser, reach it
through a Xiaomi Bluetooth gateway such as the Mi Smart Home Hub 2. This one uses
the diffuser's direct Bluetooth connection instead, the same connection your phone
uses when you stand next to it, so there is no gateway to buy and no Xiaomi
account in the loop at run time.

One switch in HomeKit:

- **Auto**: while it is on, the diffuser sprays once every few minutes. This is
  the one to drive from a presence or motion sensor, so the unit only scents a
  room while someone is in it. The tile shows whether it is on.

And the diffuser's **battery level**, with a low-battery alert, in the same
accessory's details. See [Battery](#battery).

There is no separate manual spray switch. Auto is the way the plugin sprays, and
turning it on sprays straight away. If you want a one-off spray from a terminal,
see [A spray without HomeKit](#a-spray-without-homekit).

## What you need

- A Xiaomi Smart Scent Diffuser, added in the Mi Home app on your phone, in
  Bluetooth range of the Homebridge machine. Roughly the same room, or through
  one wall. Further away than that and a spray will fail.
- A Homebridge machine with working Bluetooth LE. A Raspberry Pi running
  Homebridge OS is what this was built on. If Homebridge runs in Docker or a
  virtual machine, the container needs access to the host's Bluetooth adapter.
- Homebridge 1.6 or newer, Node 18 or newer.
- A Xiaomi account, used once, to fetch one key for your diffuser. After that
  nothing from Xiaomi is involved: no cloud, no account, no gateway.
- Python 3 on the Homebridge machine, with two packages. The steps below cover
  it.

## Install

From the Homebridge UI: **Plugins**, search `homebridge-diffuser-spray`,
**Install**. Then restart Homebridge.

Or from a terminal on the Homebridge machine:

```bash
npm install -g homebridge-diffuser-spray
```

## Getting your login key

The diffuser only takes commands from something that knows its key. The key is a
32-byte secret that belongs to your diffuser and sits in your Xiaomi account, the
same account Mi Home uses. You fetch it once, yourself, with a small community
script. Allow five minutes.

You need the diffuser already added in Mi Home. If it is not there, add it first,
because that is where the key comes from.

**1. Make a folder for the key tools and go into it.**

```bash
mkdir -p ~/diffuser-key && cd ~/diffuser-key
```

**2. Download the two scripts.** One fetches the key, the other does the Xiaomi
login. Both are MIT licensed, and the pinned version of the first is the one this
README was checked against.

```bash
curl -fsSLO https://raw.githubusercontent.com/truclk/ha-xiaomi-smart-scent-diffuser/3ad2fd3f334b63ea6bf5076fb97f7864242fe5d2/tools/get_ltmk.py
curl -fsSLO https://raw.githubusercontent.com/PiotrMachowski/Xiaomi-cloud-tokens-extractor/master/token_extractor.py
```

**3. Install Python and the packages they need.** A virtual environment keeps
this away from the rest of the system. It is also the Python the plugin will
call, so keep the path.

```bash
python3 -m venv venv
./venv/bin/pip install requests pycryptodome Pillow colorama charset-normalizer bleak cryptography
```

That makes `~/diffuser-key/venv`, which is the path the plugin uses by default,
so you do not have to change `pythonPath` later.

**4. Run it.**

```bash
./venv/bin/python get_ltmk.py
```

It asks whether to log in with a password or a QR code. The QR is nicer if you
can see it: the script serves the image on port 31415 of the machine you run it
on, so open `http://<that machine's address>:31415` and scan it with Mi Home. On a
headless Pi, password login is fine. The script sends your password only to
Xiaomi's own login server and nowhere else.

Then type the region your Mi Home account is on, and it prints your devices with
their names and models. Pick the diffuser by its number.

**5. That is it.** The key is saved to `~/.config/xiaomi-diffuser/ltmk.txt`,
readable only by you, and it is never printed. That file is what the plugin
reads. Keep it out of the plugin folder and never commit it or share it.

If it comes back saying no key was returned, the usual causes are the wrong
region or the wrong device picked from the list. Xiaomi also limits login
attempts per day, so do not sit there retrying.

## Config

Add this to the Homebridge config. Only `address` has to be changed:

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
      "batteryStateFile": "/home/homebridge/.config/xiaomi-diffuser/battery.json",
      "minGapMinutes": 5,
      "autoIntervalMinutes": 5,
      "batteryPollHours": 6
    }
  ]
}
```

`pythonPath` is the venv from step 3. The default paths assume Homebridge OS,
where Homebridge runs as the `homebridge` user with `/home/homebridge` as its
home, which is where the steps above put everything. If yours is different, set
the paths explicitly.

| Key | Default | Meaning |
| --- | --- | --- |
| `name` | Diffuser Spray | Base name; Auto becomes "Diffuser Spray Auto" |
| `address` | none, required | The diffuser's Bluetooth address |
| `pythonPath` | /home/homebridge/diffuser-key/venv/bin/python | Python with bleak and cryptography |
| `keyFile` | /home/homebridge/.config/xiaomi-diffuser/ltmk.txt | Login key, read at run time |
| `stateFile` | /home/homebridge/.config/xiaomi-diffuser/last-spray.json | Last-spray timestamp |
| `autoStateFile` | /home/homebridge/.config/xiaomi-diffuser/auto.json | Auto on or off, across restarts |
| `batteryStateFile` | /home/homebridge/.config/xiaomi-diffuser/battery.json | Last battery reading, across restarts |
| `batteryPollHours` | 6 | Hours between battery checks; 0 means only on a spray |
| `minGapMinutes` | 5 | Minimum gap between any two sprays |
| `autoIntervalMinutes` | same as gap | How often Auto sprays |
| `spraySeconds` | 0 | 0 uses the length the diffuser reports |
| `timeoutSeconds` | 120 | Kill the worker if it takes longer |
| `powerOnly` | false | Only for units that spray on power-up |

### Finding the Bluetooth address

Run `bluetoothctl` on the Homebridge machine, then `scan on`, and look for a
device advertising `xiaomi.diffuser.xw2iv`. The Mi Home app also shows the
address under the diffuser's device information. It looks like
`AA:BB:CC:DD:EE:FF`.

## How it behaves

Each spray does this:

1. Connect to the diffuser and log in with the key file.
2. Read the current power state, the spray length and the battery.
3. If it is off: switch it on, wait two seconds.
4. Fire the quick-spray action (siid 4, aiid 1).
5. Wait for the spray to finish.
6. If it was off at the start, switch it back off.

The unit refuses the spray action while it is switched off, which is why the
plugin switches it on first and puts it back afterwards. If the diffuser was
already on, it only fires the action and leaves the power alone.

A minimum gap between sprays is enforced with a timestamp file, so it survives a
Homebridge restart and two sprays cannot double up.

Typical spray: about 20 seconds, most of it the Bluetooth login.

**Auto** sprays immediately when you turn it on, then again every
`autoIntervalMinutes` while it stays on. Turn it off and the timer stops. Its
state is remembered in a file, so it comes back on after a Homebridge restart.

The automations people usually build:

- Presence or motion detected, turn **Auto** on.
- No presence for a while, turn **Auto** off.

Those automations need a HomeKit home hub and a motion or presence sensor. The
plugin itself needs neither; it only needs Bluetooth.

## Battery

The diffuser is rechargeable (USB-C, Xiaomi rates it at about 50 days a charge at
the lowest spray setting), and it reports its battery over the same Bluetooth
connection the plugin already uses. The level and charging state appear in the
diffuser accessory's details in the Home app, with HomeKit's low battery alert at
20% or below.

- A spray updates the level for free. The state read the plugin already does
  before spraying now asks for the battery at the same time, so there is no extra
  Bluetooth work.
- Otherwise the plugin checks every `batteryPollHours` hours, 6 by default. Set it
  to `0` and the level only moves when the diffuser sprays.
- Each check is a real session of about 20 seconds, most of it the login, and the
  diffuser only takes one connection at a time. That is why the default is hours
  rather than minutes.
- The level comes in 5% steps, and the charge state reads "not charging" unless it
  is on the cable.
- The last reading is saved, so after a Homebridge restart the level is there
  straight away rather than showing 0%.

Two things to expect. HomeKit does not give a battery its own tile: the level is
in the accessory's details, not printed on the switch. And until the first
reading arrives there is no battery shown at all, on purpose: a battery service
with no value would claim 0% and set off a low battery alert that is not true.

To see the reading from a terminal on the Homebridge machine, without spraying
anything. It needs the path to the installed plugin's `python` folder:

```bash
PLUGIN="$(npm root -g)/homebridge-diffuser-spray"
/home/homebridge/diffuser-key/venv/bin/python "$PLUGIN/python/spray.py" \
  --address AA:BB:CC:DD:EE:FF \
  --key-file ~/.config/xiaomi-diffuser/ltmk.txt --battery-only
```

## A spray without HomeKit

With no manual switch, a one-off spray is a terminal command on the Homebridge
machine. Leave out `--battery-only` and the script sprays once, then exits:

```bash
PLUGIN="$(npm root -g)/homebridge-diffuser-spray"
/home/homebridge/diffuser-key/venv/bin/python "$PLUGIN/python/spray.py" \
  --address AA:BB:CC:DD:EE:FF \
  --key-file ~/.config/xiaomi-diffuser/ltmk.txt
```

It prints what it is doing, including the battery, and it keeps a 5 minute gap
between sprays by default. Pass `--gap <minutes>` to match your `minGapMinutes`,
or `--gap 0` to ignore the gap.

## Which model this fits

One diffuser, three codes:

| Code | What it is |
| --- | --- |
| `MJXFJ03XW` | the model number on Xiaomi's global product page |
| `BHR9290GL` | the global retail code the same product is sold under |
| `xiaomi.diffuser.xw2iv` | the MIoT model string the unit advertises over Bluetooth, and the one to look for in a scan |

This plugin was built and tested on one unit of `xiaomi.diffuser.xw2iv`. That is
the overseas build of the device Xiaomi sells as the Xiaomi Smart Scent Diffuser,
the one Mi Home lists as the Automatic Fragrance Machine 2 Smart Edition.

Two other model strings exist and are **not tested**: `xiaomi.diffuser.xw002`
(the China build of the same hardware, which the protocol code in `python/` was
reverse engineered on) and `xiaomi.diffuser.03wh`. They share the protocol, so
they may work, but nobody has run this plugin on them. Treat them as unproven.

## If you would rather use a gateway

There is a second route to HomeKit. `homebridge-miot` can expose this diffuser as
a child of a Xiaomi Bluetooth gateway, such as the Mi Smart Home Hub 2. Xiaomi's
own device database marks this unit as needing a gateway, and that is the route
homebridge-miot takes: the unit reaches Homebridge through the gateway, not
through the Homebridge machine's Bluetooth.

This plugin is the route without one. No extra hardware, the unit talks to the
machine it is already near, and you get the occupancy-driven Auto switch
described above.

## Limits

- The diffuser accepts **one** Bluetooth connection at a time. While a spray or a
  battery check is running, the Mi Home app on your phone cannot reach it.
  Outside those it is left alone.
- Its own timed spray keeps running whenever the unit is on, at 10, 15 or 20
  minutes. There is no way to switch that off; the unit clamps any other interval
  back to 20.
- With Auto at 5 minutes you get a spray every 5 minutes while a room is
  occupied, which is a lot of scent. 10 or 15 is gentler.
- HomeKit gets its answer immediately when the switch is flipped; the Bluetooth
  work carries on in the background. That is deliberate, so Homebridge does not
  log "slow to respond" warnings for the tile.
- One accessory, one switch. An earlier version also had a manual Spray switch in
  the same accessory, and the Home app then drew the tile as a "1 On · 1 Off"
  summary of the two. The manual switch is gone, so the tile is just the Auto
  state.

## Troubleshooting

- `spawn ... ENOENT`: `pythonPath` points at a Python that is not there. Check
  the venv path from step 3 and that `bleak` and `cryptography` are installed in
  it.
- `cannot read the key`: `keyFile` is missing, or the file is not 64 hex
  characters. Re-run the key step.
- The old **Spray** switch disappears after updating to 1.1.0. That is on
  purpose: the accessory is the Auto switch now. If the Home app still shows it
  after the update, restart the child bridge once.
- `skipped: minimum gap has not passed` in the log is the `minGapMinutes` guard
  doing its job.
- **Auto reads on but nothing sprays.** From 1.0.0 the Auto tile follows the saved
  state file, so if it is on, the timer is running. Look for `[auto]` lines in the
  log: a `spray failed` line there is a Bluetooth problem, not a scheduling one.
  Turning Auto off and on again forces a spray straight away.
- **No battery shown.** Nothing is published until the first reading arrives. If
  the level never appears, run the `--battery-only` command above and read what it
  prints: it names the failure, usually the key file or the unit being out of
  range.
- A spray that fails with a Bluetooth error usually means the unit is out of
  range, flat, or the Mi Home app is holding the connection.

## Privacy

Nothing leaves your network at run time. The plugin runs a local Python script
that speaks Bluetooth to the diffuser. Your Xiaomi account is only involved in
the key step above, once, on your own machine.

## Licence

MIT. `python/miot_ble_specv2.py` and `python/channel.py` come from
clairefiorettiythzr6802-eng/xiaomi-diffuser-ble (MIT) and are unmodified. See
NOTICE.

Not affiliated with Xiaomi. "Xiaomi" and "Mi Home" are trademarks of their
owners.
