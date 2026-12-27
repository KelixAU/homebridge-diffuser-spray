'use strict';

const { spawn } = require('child_process');
const os = require('os');
const path = require('path');

const PLUGIN_NAME = 'homebridge-diffuser-spray';
const PLATFORM_NAME = 'DiffuserSpray';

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

class DiffuserSprayPlatform {
  constructor(log, config, api) {
    this.log = log;
    this.config = config || {};
    this.api = api;
    this.cached = [];
    this.busy = false;
    this.service = null;

    if (!config) {
      return;
    }

    this.name = this.config.name || 'Diffuser Spray';
    this.opts = {
      pythonPath: expandHome(this.config.pythonPath || '/home/homebridge/diffuser-key/venv/bin/python'),
      scriptPath: path.join(__dirname, 'python', 'spray.py'),
      address: this.config.address || 'AA:BB:CC:DD:EE:FF',
      keyFile: expandHome(this.config.keyFile || '/home/homebridge/.config/xiaomi-diffuser/ltmk.txt'),
      stateFile: expandHome(this.config.stateFile || '/home/homebridge/.config/xiaomi-diffuser/last-spray.json'),
      gapMinutes: Number(this.config.minGapMinutes === undefined ? 5 : this.config.minGapMinutes),
      spraySeconds: Number(this.config.spraySeconds || 0),
      timeoutSeconds: Number(this.config.timeoutSeconds || 120),
    };

    api.on('didFinishLaunching', () => this.publish());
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

    this.service = this.accessory.getService(this.api.hap.Service.Switch)
      || this.accessory.addService(this.api.hap.Service.Switch, this.name);
    this.service
      .getCharacteristic(this.api.hap.Characteristic.On)
      .onSet((value) => this.handleSet(value));

    this.log.info('Spray switch ready for %s', this.opts.address);
  }

  async handleSet(value) {
    if (!value) {
      return;
    }
    if (this.busy) {
      this.log.info('Already spraying, ignoring this press.');
      return;
    }
    this.busy = true;
    this.service.updateCharacteristic(this.api.hap.Characteristic.On, true);
    try {
      const result = await runSpray(this.opts);
      if (result.code === 0) {
        this.log.info('Sprayed once.');
      } else if (result.code === 3) {
        this.log.info('Skipped: minimum gap has not passed yet.');
      } else {
        const tail = (result.stderr || result.stdout || '').trim().split('\n').slice(-3).join(' | ');
        this.log.warn('Spray failed (exit %s): %s', result.code, tail || 'no output');
      }
    } catch (err) {
      this.log.error('Spray failed: %s', err.message);
    } finally {
      this.busy = false;
      setTimeout(() => {
        try {
          this.service.updateCharacteristic(this.api.hap.Characteristic.On, false);
        } catch (err) { /* accessory may be gone */ }
      }, 1500);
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
