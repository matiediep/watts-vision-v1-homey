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
    const configuration = this.getConfiguration();
    return {
      pollMinutes: configuration.pollMinutes,
      username: configuration.username ?? configuration.credentials?.username ?? '',
      connected: Boolean(this.getPrimarySession(configuration)?.refreshToken),
    };
  }

  getPrimarySession(configuration = this.getConfiguration()) {
    return configuration.sessions?.find(session => session.username === configuration.username);
  }

  queueSettings(operation) {
    const write = this.settingsWrite.then(operation);
    this.settingsWrite = write.catch(() => {});
    return write;
  }

  saveConfiguration(input, { firstPairing = false } = {}) {
    return this.queueSettings(() => this.applyConfiguration(input, firstPairing));
  }

  async applyConfiguration(input, firstPairing) {
    const driver = this.homey.drivers.getDriver('thermostat');
    try {
      const previous = this.getConfiguration();
      if (firstPairing && this.getPrimarySession(previous)?.refreshToken) return this.getPublicConfiguration();
      const { username, password } = input;
      const pollMinutes = firstPairing ? previous.pollMinutes : input.pollMinutes;
      if (!Number.isInteger(pollMinutes) || pollMinutes < 1 || pollMinutes > 1440) {
        throw new WattsError('pollInterval');
      }
      const email = typeof username === 'string' ? username.trim() : '';
      const newPassword = typeof password === 'string' ? password : '';
      if (firstPairing && !newPassword) throw new WattsError('credentials');
      if (newPassword) {
        if (!email) throw new WattsError('credentials');
        const client = await this.signIn(email, newPassword);
        const homes = await client.listHomes();
        if (!homes.length) throw new WattsError('installation');
        this.saveSession(client, homes, { primary: true, pollMinutes });
      } else {
        if (email !== this.getPublicConfiguration().username) throw new WattsError('credentials');
        this.homey.settings.set(CONFIG_KEY, { ...previous, pollMinutes });
      }
      driver.configurePolling();
      if (newPassword) driver.refreshDevices().catch(() => this.error(driver.errorMessage('connection')));
      return this.getPublicConfiguration();
    } catch (error) {
      throw new Error(driver.errorMessage(error.code));
    }
  }

  async signIn(username, password) {
    const client = new WattsClient(username);
    await client.signIn(password);
    // Verify that Watts accepts renewal before discarding the old credentials.
    await client.refreshAccessToken();
    return client;
  }

  saveSession(client, homes, { primary, pollMinutes } = {}) {
    const configuration = this.getConfiguration();
    const { username, refreshToken } = client;
    const session = { username, refreshToken, homeIds: homes.map(home => home.id) };
    const next = {
      ...configuration,
      pollMinutes: pollMinutes ?? configuration.pollMinutes,
      username: primary ? username : (configuration.username ?? username),
      sessions: [...(configuration.sessions ?? []).filter(item => item.username !== username), session],
    };
    if (configuration.credentials?.username === username) {
      delete next.credentials;
      delete next.homeIds;
    }
    this.homey.settings.set(CONFIG_KEY, next);
    this.homey.drivers.getDriver('thermostat').rememberClient(client);
    return session;
  }

  updateRefreshToken(username, expectedToken, refreshToken) {
    const configuration = this.getConfiguration();
    const session = configuration.sessions?.find(item => item.username === username);
    if (session?.refreshToken !== expectedToken) return;
    this.homey.settings.set(CONFIG_KEY, {
      ...configuration,
      sessions: configuration.sessions.map(item => item === session ? { ...item, refreshToken } : item),
    });
  }

  getDeviceSession(device, configuration = this.getConfiguration()) {
    const { homeId } = device.getData();
    const primary = this.getPrimarySession(configuration);
    if (primary?.homeIds.includes(homeId)) return primary;
    return configuration.sessions?.find(session => session.homeIds.includes(homeId));
  }

  async getDeviceClient(device) {
    let session = this.getDeviceSession(device);
    if (device.getStoreValue('credentials') || (!session && this.getConfiguration().credentials)) {
      session = await this.queueSettings(() => this.migrateDeviceSession(device));
    }
    if (!session) throw new WattsError('configureAccount');
    return this.homey.drivers.getDriver('thermostat').getClient(session);
  }

  async migrateDeviceSession(device) {
    const configuration = this.getConfiguration();
    const session = this.getDeviceSession(device, configuration);
    const stored = device.getStoreValue('credentials');
    if (session?.refreshToken) {
      if (stored) await device.unsetStoreValue('credentials');
      return session;
    }
    const { homeId } = device.getData();
    const account = configuration.credentials;
    const central = account && (configuration.homeIds?.includes(homeId) ||
      account.username === device.getStoreValue('accountUsername') || account.username === stored?.username);
    const legacy = central ? account : stored;
    if (!legacy?.password) return session;
    const client = await this.signIn(legacy.username, legacy.password);
    const homes = await client.listHomes();
    if (!homes.some(home => home.id === homeId)) throw new WattsError('installation');
    const migrated = this.saveSession(client, homes, { primary: Boolean(central) });
    if (stored) await device.unsetStoreValue('credentials');
    return migrated;
  }

  getInstallations() {
    const installations = new Map();
    for (const device of this.homey.drivers.getDriver('thermostat').getDevices()) {
      const { homeId } = device.getData();
      if (!homeId || installations.has(homeId)) continue;
      const name = device.getStoreValue('homeName') ||
        `${this.homey.__('installation')} (${device.getName()})`;
      installations.set(homeId, { id: homeId, name, device });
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
      const client = await this.getDeviceClient(installation.device);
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
