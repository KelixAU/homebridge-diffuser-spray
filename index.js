'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PLUGIN_NAME = 'homebridge-diffuser-spray';
const PLATFORM_NAME = 'DiffuserSpray';
const AUTO_SUBTYPE = 'auto';
const BATTERY_SUBTYPE = 'battery';
const LOW_BATTERY_PERCENT = 20;
// The first battery reading after a restart waits a little, so it does not race
// the Bluetooth work a restart can set off.
const FIRST_BATTERY_READ_MS = 45 * 1000;

function expandHome(p) {
  if (!p) return p;
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

function buildArgs(opts) {
  const args = [
    opts.scriptPath,
    '--address', opts.address,
    '--key-file', opts.keyFile,
    '--state-file', opts.stateFile,
    '--gap', String(opts.gapMinutes),
  ];
  if (opts.spraySeconds) args.push('--spray-seconds', String(opts.spraySeconds));
  if (opts.powerOnly) args.push('--power-only');
  return args;
}

function buildBatteryArgs(opts) {
  return [
    opts.scriptPath,
    '--address', opts.address,
    '--key-file', opts.keyFile,
    '--battery-only',
  ];
}

function runWorker(args, opts) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(opts.pythonPath, args, {
        env: { ...process.env, HOME: os.homedir(), PYTHONUNBUFFERED: '1' },
      });
    } catch (err) {
      reject(err);
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        try { child.kill('SIGKILL'); } catch (err) { /* ignore */ }
      }
    }, Math.max(30, opts.timeoutSeconds || 120) * 1000);
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (err) => {
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code, signal) => {
      settled = true;
      clearTimeout(timer);
      resolve({ code: code === null ? -1 : code, signal, stdout, stderr });
    });
  });
}

function runSpray(opts) {
  return runWorker(buildArgs(opts), opts);
}

// The Python worker prints its battery reading as a JSON line, so the plugin can
// pick it up from any run: a spray, or a check on its own.
function parseBattery(stdout) {
  const lines = String(stdout || '').split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (!line.startsWith('battery-json:')) continue;
    try {
      const parsed = JSON.parse(line.slice('battery-json:'.length).trim());
      if (parsed && typeof parsed.level === 'number') return parsed;
    } catch (err) {
      return null;
    }
  }
  return null;
}

function readAutoState(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')).auto === true;
  } catch (err) {
    return false;
  }
}

function writeAutoState(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ auto: !!value }));
  } catch (err) { /* not fatal */ }
}

function readBatteryState(file) {
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (saved && typeof saved.level === 'number') return saved;
    return null;
  } catch (err) {
    return null;
  }
}

function writeBatteryState(file, reading) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(reading));
  } catch (err) { /* not fatal */ }
}

class DiffuserSprayPlatform {
  constructor(log, config, api) {
    this.log = log;
    this.config = config || {};
    this.api = api;
    this.cached = [];
    this.busy = false;
    this.timer = null;
    this.autoOn = false;
    this.sprayService = null;
    this.autoService = null;
    this.batteryService = null;
    this.batteryTimer = null;
    this.batteryStartTimer = null;
    this.hasBatteryValue = false;

    if (!config) {
      return;
    }

    this.name = this.config.name || 'Diffuser Spray';
    this.opts = {
      pythonPath: expandHome(this.config.pythonPath || '/home/homebridge/diffuser-key/venv/bin/python'),
      scriptPath: path.join(__dirname, 'python', 'spray.py'),
      address: this.config.address,
      keyFile: expandHome(this.config.keyFile || '/home/homebridge/.config/xiaomi-diffuser/ltmk.txt'),
      stateFile: expandHome(this.config.stateFile || '/home/homebridge/.config/xiaomi-diffuser/last-spray.json'),
      gapMinutes: Number(this.config.minGapMinutes === undefined ? 5 : this.config.minGapMinutes),
      spraySeconds: Number(this.config.spraySeconds || 0),
      timeoutSeconds: Number(this.config.timeoutSeconds || 120),
      powerOnly: this.config.powerOnly === true,
    };
    if (!this.opts.address) {
      this.log.error('No "address" in the config. Put the Bluetooth address of your diffuser there, for example AA:BB:CC:DD:EE:FF.');
      return;
    }
    if (!/^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/.test(this.opts.address)) {
      this.log.warn('"%s" does not look like a Bluetooth address. It should look like AA:BB:CC:DD:EE:FF.', this.opts.address);
    }

    this.autoStateFile = expandHome(
      this.config.autoStateFile || '/home/homebridge/.config/xiaomi-diffuser/auto.json');
    this.autoIntervalMinutes = Number(
      this.config.autoIntervalMinutes === undefined
        ? this.opts.gapMinutes
        : this.config.autoIntervalMinutes);
    this.batteryStateFile = expandHome(
      this.config.batteryStateFile || '/home/homebridge/.config/xiaomi-diffuser/battery.json');
    this.batteryPollHours = Number(
      this.config.batteryPollHours === undefined ? 6 : this.config.batteryPollHours);
    if (!(this.batteryPollHours > 0)) {
      this.batteryPollHours = 0;
    }

    api.on('didFinishLaunching', () => {
      this.publish();
      if (readAutoState(this.autoStateFile)) {
        this.log.info('Auto spray was on before the restart, resuming it.');
        this.startAuto();
      }
      this.scheduleBatteryPoll();
    });
    api.on('shutdown', () => {
      this.clearTimer();
      this.clearBatteryTimer();
    });
  }

  configureAccessory(accessory) {
    this.cached.push(accessory);
  }

  publish() {
    const uuid = this.api.hap.uuid.generate(PLUGIN_NAME + ':' + this.opts.address);
    let accessory = this.cached.find((a) => a.UUID === uuid);
    if (accessory) {
      this.accessory = accessory;
    } else {
      this.accessory = new this.api.platformAccessory(this.name, uuid);
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [this.accessory]);
    }

    const info = this.accessory.getService(this.api.hap.Service.AccessoryInformation)
      || this.accessory.addService(this.api.hap.Service.AccessoryInformation);
    info
      .setCharacteristic(this.api.hap.Characteristic.Manufacturer, 'Xiaomi')
      .setCharacteristic(this.api.hap.Characteristic.Model, 'xiaomi.diffuser.xw2iv')
      .setCharacteristic(this.api.hap.Characteristic.SerialNumber, this.opts.address);

    this.sprayService = this.accessory.getService(this.api.hap.Service.Switch)
      || this.accessory.addService(this.api.hap.Service.Switch, this.name);
    this.sprayService
      .getCharacteristic(this.api.hap.Characteristic.On)
      .onSet((value) => this.handleSpraySet(value));

    this.autoService = this.accessory.getServiceById(this.api.hap.Service.Switch, AUTO_SUBTYPE)
      || this.accessory.addService(this.api.hap.Service.Switch, this.name + ' Auto', AUTO_SUBTYPE);
    this.autoService
      .getCharacteristic(this.api.hap.Characteristic.On)
      .onSet((value) => this.handleAutoSet(value));

    // Whether Auto is running is decided by the state file, not by HomeKit's own
    // memory of the tile, so publish the same answer here. Without this the tile
    // can read on from before a restart while no timer is running at all.
    const autoWasOn = readAutoState(this.autoStateFile);
    try {
      this.autoService.updateCharacteristic(this.api.hap.Characteristic.On, autoWasOn);
    } catch (err) {
      this.autoService.setCharacteristic(this.api.hap.Characteristic.On, autoWasOn);
    }

    // The Home app draws one tile per accessory, and that tile follows the
    // accessory's primary service. Auto is the state worth seeing at a glance, so
    // it is the primary service; Spray is still there inside the tile. HAP keeps
    // the flag in its cached accessory database, so this only has to be set once.
    if (typeof this.autoService.setPrimaryService === 'function') {
      this.autoService.setPrimaryService(true);
    }

    // Spray is a button, not a state: it is never legitimately on when the plugin
    // starts, so a stale "on" left in HomeKit's cache is cleared here.
    try {
      this.sprayService.updateCharacteristic(this.api.hap.Characteristic.On, false);
    } catch (err) { /* not published yet */ }

    // The battery lives on the accessory that is already there, so the service
    // only appears once there is a reading to show. A service with no reading
    // would report 0% and a low battery that is not true.
    const savedBattery = readBatteryState(this.batteryStateFile);
    if (savedBattery) {
      this.applyBattery(savedBattery, 'saved');
    }

    this.log.info('Spray switch ready for %s (auto every %s min)',
      this.opts.address, this.autoIntervalMinutes);
  }

  async sprayOnce(reason) {
    if (this.busy) {
      this.log.info('Skipping %s spray: one is already running.', reason);
      return;
    }
    this.busy = true;
    try {
      const result = await runSpray(this.opts);
      const reading = parseBattery(result.stdout);
      if (reading) {
        this.applyBattery(reading, 'spray');
      }
      if (result.code === 0) {
        this.log.info('[%s] sprayed once.', reason);
      } else if (result.code === 3) {
        this.log.info('[%s] skipped: minimum gap has not passed yet.', reason);
      } else {
        const tail = (result.stderr || result.stdout || '').trim().split('\n').slice(-3).join(' | ');
        this.log.warn('[%s] spray failed (exit %s): %s', reason, result.code, tail || 'no output');
      }
    } catch (err) {
      this.log.error('[%s] spray failed: %s', reason, err.message);
    } finally {
      this.busy = false;
    }
  }

  // Both handlers return synchronously on purpose. HomeKit gets its answer
  // immediately and the Bluetooth work carries on in the background, which is
  // what stops Homebridge logging "slow to respond" warnings.
  handleSpraySet(value) {
    if (!value) {
      return;
    }
    this.sprayOnce('manual')
      .catch((err) => this.log.error('manual spray failed: %s', err && err.message))
      .finally(() => {
        setTimeout(() => {
          try {
            this.sprayService.updateCharacteristic(this.api.hap.Characteristic.On, false);
          } catch (err) { /* accessory may be gone */ }
        }, 1500);
      });
  }

  handleAutoSet(value) {
    if (value) {
      this.startAuto();
    } else {
      this.stopAuto();
    }
  }

  startAuto() {
    if (this.autoOn && this.timer) {
      // HomeKit can send the same On several times in a row. Starting over would
      // throw away the running timer and push the next spray out, so a repeated
      // On is ignored.
      return;
    }
    this.autoOn = true;
    writeAutoState(this.autoStateFile, true);
    try {
      this.autoService.updateCharacteristic(this.api.hap.Characteristic.On, true);
    } catch (err) { /* not published yet */ }
    this.clearTimer();
    this.sprayOnce('auto-start');
    const ms = Math.max(1, this.autoIntervalMinutes) * 60 * 1000;
    this.timer = setInterval(() => this.sprayOnce('auto'), ms);
    this.log.info('Auto spray on, every %s minutes.', this.autoIntervalMinutes);
  }

  stopAuto() {
    this.autoOn = false;
    writeAutoState(this.autoStateFile, false);
    this.clearTimer();
    try {
      this.autoService.updateCharacteristic(this.api.hap.Characteristic.On, false);
    } catch (err) { /* not published yet */ }
    this.log.info('Auto spray off.');
  }

  clearTimer() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  // ------------------------------------------------------------------ battery
  ensureBatteryService() {
    if (this.batteryService) {
      return this.batteryService;
    }
    if (!this.accessory) {
      return null;
    }
    this.batteryService = this.accessory.getServiceById(this.api.hap.Service.Battery, BATTERY_SUBTYPE)
      || this.accessory.addService(this.api.hap.Service.Battery, this.name + ' Battery', BATTERY_SUBTYPE);
    return this.batteryService;
  }

  chargingStateFor(value) {
    const states = this.api.hap.Characteristic.ChargingState;
    if (value === 1) return states.CHARGING;
    if (value === 3) return states.NOT_CHARGEABLE;
    return states.NOT_CHARGING;
  }

  // source is 'spray', 'poll' or 'saved': only a fresh reading is written back.
  applyBattery(reading, source) {
    const level = Number(reading && reading.level);
    if (!Number.isFinite(level)) {
      return;
    }
    const service = this.ensureBatteryService();
    if (!service) {
      return;
    }
    const hap = this.api.hap;
    const percent = Math.max(0, Math.min(100, Math.round(level)));
    const charging = reading.charging === null || reading.charging === undefined
      ? null
      : Number(reading.charging);

    service.updateCharacteristic(hap.Characteristic.BatteryLevel, percent);
    service.updateCharacteristic(
      hap.Characteristic.StatusLowBattery,
      percent <= LOW_BATTERY_PERCENT
        ? hap.Characteristic.StatusLowBattery.BATTERY_LEVEL_LOW
        : hap.Characteristic.StatusLowBattery.BATTERY_LEVEL_NORMAL);
    if (charging !== null && Number.isFinite(charging)) {
      service.updateCharacteristic(hap.Characteristic.ChargingState, this.chargingStateFor(charging));
    }
    this.hasBatteryValue = true;

    if (source !== 'saved') {
      writeBatteryState(this.batteryStateFile, {
        level: percent,
        charging: Number.isFinite(charging) ? charging : null,
        ts: Date.now(),
      });
      const chargeText = charging === 1 ? 'charging'
        : charging === 3 ? 'not chargeable'
          : charging === 2 ? 'not charging'
            : 'charge state unknown';
      this.log.info('Battery %s%% (%s), %s.', percent, chargeText,
        source === 'spray' ? 'from the spray' : 'from a battery check');
    }
  }

  async pollBattery() {
    if (this.busy) {
      this.log.info('Skipping the battery check: the diffuser is already in use.');
      return;
    }
    this.busy = true;
    try {
      const result = await runWorker(buildBatteryArgs(this.opts), this.opts);
      const reading = parseBattery(result.stdout);
      if (reading) {
        this.applyBattery(reading, 'poll');
        return;
      }
      const tail = (result.stderr || result.stdout || '').trim().split('\n').slice(-2).join(' | ');
      this.log.warn('Battery check failed (exit %s): %s', result.code, tail || 'no output');
    } catch (err) {
      this.log.warn('Battery check failed: %s', err.message);
    } finally {
      this.busy = false;
    }
  }

  scheduleBatteryPoll() {
    this.clearBatteryTimer();
    if (!(this.batteryPollHours > 0)) {
      this.log.info('Battery polling off: the level updates on each spray.');
      return;
    }
    const ms = this.batteryPollHours * 60 * 60 * 1000;
    const first = this.hasBatteryValue ? ms : FIRST_BATTERY_READ_MS;
    this.batteryStartTimer = setTimeout(() => {
      this.batteryStartTimer = null;
      this.pollBattery();
      this.batteryTimer = setInterval(() => this.pollBattery(), ms);
    }, first);
  }

  clearBatteryTimer() {
    if (this.batteryStartTimer) {
      clearTimeout(this.batteryStartTimer);
      this.batteryStartTimer = null;
    }
    if (this.batteryTimer) {
      clearInterval(this.batteryTimer);
      this.batteryTimer = null;
    }
  }
}

module.exports = (api) => {
  api.registerPlatform(PLUGIN_NAME, PLATFORM_NAME, DiffuserSprayPlatform);
};
module.exports.runSpray = runSpray;
module.exports.buildArgs = buildArgs;
module.exports.buildBatteryArgs = buildBatteryArgs;
module.exports.parseBattery = parseBattery;
module.exports.DiffuserSprayPlatform = DiffuserSprayPlatform;
module.exports.PLUGIN_NAME = PLUGIN_NAME;
module.exports.PLATFORM_NAME = PLATFORM_NAME;
