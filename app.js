'use strict';

const Homey = require('homey');
const { PROGRAM_MODE, WattsClient, WattsError } = require('./lib/watts');
const { holidayPeriod } = require('./lib/holiday-dates');
const CONFIG_KEY = 'watts_configuration';
const DEFAULT_POLL_MINUTES = 15;

module.exports = class WattsApp extends Homey.App {
  holidayWrites = new Map();
  settingsWrite = Promise.resolve();

  async onInit() {
    const flow = this.homey.flow;
    flow.getActionCard('adjust_temperature').registerRunListener(({ device, degrees }) =>
      device.changeTemperature(degrees, true));
    flow.getActionCard('set_program_mode').registerRunListener(({ device, mode }) =>
      device.triggerCapabilityListener(PROGRAM_MODE, mode));
    flow.getActionCard('start_boost').registerRunListener(({ device, temperature, minutes }) =>
      device.startBoost(temperature, minutes));
    flow.getActionCard('stop_boost').registerRunListener(({ device }) => device.stopBoost());
    flow.getConditionCard('program_mode_is').registerRunListener(({ device, mode }) =>
      device.getCapabilityValue(PROGRAM_MODE) === mode);

    for (const id of ['set_holiday', 'cancel_holiday']) {
      flow.getActionCard(id)
        .registerArgumentAutocompleteListener('installation', query => this.listInstallations(query))
        .registerRunListener(args => this.runHoliday(id === 'set_holiday', args));
    }
  }

  getConfiguration() {
    return this.homey.settings.get(CONFIG_KEY) ?? { pollMinutes: DEFAULT_POLL_MINUTES };
  }

  getPublicConfiguration() {
    const { pollMinutes, credentials } = this.getConfiguration();
    return { pollMinutes, username: credentials?.username ?? '', hasPassword: Boolean(credentials?.password) };
  }

  saveConfiguration(input, { firstPairing = false } = {}) {
    const write = this.settingsWrite.then(() => this.applyConfiguration(input, firstPairing));
    this.settingsWrite = write.catch(() => {});
    return write;
  }

  async applyConfiguration(input, firstPairing) {
    const driver = this.homey.drivers.getDriver('thermostat');
    try {
      const previous = this.getConfiguration();
      if (firstPairing && previous.credentials) return this.getPublicConfiguration();
      const { username, password } = input;
      const pollMinutes = firstPairing ? previous.pollMinutes : input.pollMinutes;
      if (!Number.isInteger(pollMinutes) || pollMinutes < 1 || pollMinutes > 1440) {
        throw new WattsError('pollInterval');
      }
      const email = typeof username === 'string' ? username.trim() : '';
      const newPassword = typeof password === 'string' ? password : '';
      if (firstPairing && !newPassword) throw new WattsError('credentials');
      const next = { ...previous, pollMinutes };
      if (newPassword) {
        if (!email) throw new WattsError('credentials');
        const credentials = { username: email, password: newPassword };
        const client = new WattsClient(credentials);
        const homes = await client.listHomes();
        if (!homes.length) throw new WattsError('installation');
        Object.assign(next, { credentials, homeIds: homes.map(home => home.id) });
      } else if (email !== (previous.credentials?.username ?? '')) {
        throw new WattsError('credentials');
      }
      this.homey.settings.set(CONFIG_KEY, next);
      driver.configurePolling();
      if (newPassword) {
        driver.accounts.clear();
        driver.refreshDevices().catch(error => this.error(error.message));
      }
      return this.getPublicConfiguration();
    } catch (error) {
      throw new Error(driver.errorMessage(error.code));
    }
  }

  getInstallations() {
    const installations = new Map();
    for (const device of this.homey.drivers.getDriver('thermostat').getDevices()) {
      const { homeId } = device.getData();
      const credentials = device.getCredentials();
      if (!homeId || !credentials || installations.has(homeId)) continue;
      const name = device.getStoreValue('homeName') ||
        `${this.homey.__('installation')} (${device.getName()})`;
      installations.set(homeId, { id: homeId, name, credentials });
    }
    return installations;
  }

  listInstallations(query) {
    return Array.from(this.getInstallations().values(), ({ id, name }) => ({ id, name }))
      .filter(item => item.name.toLowerCase().includes(query.toLowerCase()));
  }

  async runHoliday(enable, args) {
    const driver = this.homey.drivers.getDriver('thermostat');
    try {
      const installations = this.getInstallations();
      const installation = args.installation
        ? installations.get(args.installation.id)
        : installations.size === 1 ? installations.values().next().value : undefined;
      if (!installation) throw new WattsError('installation');
      const holiday = enable ? holidayPeriod(args, this.homey.clock.getTimezone()) : null;
      const client = driver.getClient(installation.credentials);
      const previous = this.holidayWrites.get(installation.id) ?? Promise.resolve();
      const write = previous.catch(() => {}).then(() => client.changeHoliday(installation.id, holiday));
      this.holidayWrites.set(installation.id, write);
      try {
        await write;
      } finally {
        if (this.holidayWrites.get(installation.id) === write) this.holidayWrites.delete(installation.id);
      }
    } catch (error) {
      throw new Error(driver.errorMessage(error.code));
    }
  }
};
