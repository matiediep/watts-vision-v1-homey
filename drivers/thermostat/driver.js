'use strict';

const Homey = require('homey');
const { WattsClient, WattsError } = require('../../lib/watts');
const errorMessages = require('../../locales/en.json').errors;

module.exports = class WattsThermostatDriver extends Homey.Driver {
  accounts = new Map();

  async onInit() {
    this.configurePolling();
  }

  configurePolling() {
    if (this.pollTimer) this.homey.clearInterval(this.pollTimer);
    const { pollMinutes } = this.homey.app.getConfiguration();
    this.pollTimer = this.homey.setInterval(() => this.refreshDevices(), pollMinutes * 60_000);
  }

  async refreshDevices() {
    return Promise.allSettled(this.getDevices().map(device => device.refresh()));
  }

  async onUninit() {
    this.homey.clearInterval(this.pollTimer);
  }

  getClient(credentials) {
    const key = JSON.stringify([credentials.username, credentials.password]);
    if (!this.accounts.has(key)) this.accounts.set(key, new WattsClient(credentials));
    return this.accounts.get(key);
  }

  async onPair(session) {
    session.setHandler('account_status', async () =>
      Boolean(this.homey.app.getConfiguration().credentials));
    session.setHandler('login', async credentials => {
      await this.homey.app.saveConfiguration(credentials ?? {}, { firstPairing: true });
      return true;
    });
    session.setHandler('list_devices', async () => {
      try {
        const { credentials } = this.homey.app.getConfiguration();
        if (!credentials) throw new WattsError('configureAccount');
        const client = this.getClient(credentials);
        const homes = await client.listHomes();
        const devices = [];
        for (const home of homes) {
          const thermostats = await client.listThermostats(home.id);
          devices.push(...thermostats.map(device => ({
            name: homes.length > 1 && home.name ? `${home.name} · ${device.name}` : device.name,
            data: { id: JSON.stringify([home.id, device.id]), homeId: home.id, deviceId: device.id },
            store: { homeName: home.name, accountUsername: credentials.username },
          })));
        }
        if (!devices.length) throw new WattsError('empty');
        return devices;
      } catch (error) {
        throw new Error(this.errorMessage(error.code));
      }
    });
  }

  errorMessage(code) {
    return this.homey.__(`errors.${Object.hasOwn(errorMessages, code) ? code : 'connection'}`);
  }
};
