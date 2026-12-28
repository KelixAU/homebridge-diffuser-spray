'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PLUGIN_NAME = 'homebridge-diffuser-spray';
const PLATFORM_NAME = 'DiffuserSpray';
const AUTO_SUBTYPE = 'auto';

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

function runSpray(opts) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(opts.pythonPath, buildArgs(opts), {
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

    api.on('didFinishLaunching', () => {
      this.publish();
      if (readAutoState(this.autoStateFile)) {
        this.log.info('Auto spray was on before the restart, resuming it.');
        this.startAuto();
      }
    });
    api.on('shutdown', () => this.clearTimer());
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
}

module.exports = (api) => {
  api.registerPlatform(PLUGIN_NAME, PLATFORM_NAME, DiffuserSprayPlatform);
};
module.exports.runSpray = runSpray;
module.exports.buildArgs = buildArgs;
module.exports.DiffuserSprayPlatform = DiffuserSprayPlatform;
module.exports.PLUGIN_NAME = PLUGIN_NAME;
module.exports.PLATFORM_NAME = PLATFORM_NAME;
