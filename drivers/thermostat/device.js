'use strict';

const Homey = require('homey');
const { PROGRAM_MODE } = require('../../lib/watts');
const BATTERY_ALARM = 'alarm_battery';
const REFRESH = 'watts_refresh';
const ACTIVITY = 'watts_activity';
const TEMPERATURE_HISTORY = 'lastTemperatureChange';
const TEMPERATURE_WARNING_MS = 24 * 60 * 60 * 1000;
const WRITE_REFRESH_DELAYS = [5_000, 15_000];
const PROGRAM_CONFIRM_MS = 30_000;

module.exports = class WattsThermostat extends Homey.Device {
  pendingWrites = 0;
  writeQueue = Promise.resolve();
  programModeDeadline = 0;

  async onInit() {
    const { homeId, deviceId } = this.getData();
    for (const capability of [PROGRAM_MODE, BATTERY_ALARM, REFRESH, ACTIVITY]) {
      if (!this.hasCapability(capability)) await this.addCapability(capability);
    }

    this.registerCapabilityListener('target_temperature', value => this.changeTemperature(value));
    this.registerCapabilityListener(REFRESH, async () => {
      await this.writeQueue;
      await this.refresh();
    });
    this.registerCapabilityListener(PROGRAM_MODE, value => this.enqueueWrite(async () => {
      const client = await this.getWattsClient();
      await client.setProgramMode(homeId, deviceId, value);
      this.requestedProgramMode = value;
      this.programModeDeadline = Date.now() + PROGRAM_CONFIRM_MS;
    }));

    this.initialized = true;
    await this.refresh().catch(error => this.error(error.message));
  }

  getWattsClient() {
    return this.homey.app.getDeviceClient(this);
  }

  async refresh() {
    if (!this.initialized || this.deleted || this.pendingWrites) return;
    if (!this.refreshRequest) {
      this.refreshRequest = this.readDevice().finally(() => { this.refreshRequest = null; });
    }
    return this.refreshRequest;
  }

  async readDevice() {
    const { homeId, deviceId } = this.getData();
    const latestWrite = this.writeQueue;
    let connection;
    let temperatureUnchanged;
    try {
      const client = await this.getWattsClient();
      connection = client.isGatewayOffline(homeId).catch(() => null);
      const device = await client.getThermostat(homeId, deviceId);
      if (this.deleted || latestWrite !== this.writeQueue) return;
      await this.updateCapability('measure_temperature', device.temperature);
      temperatureUnchanged = await this.checkTemperatureUnchanged(device.temperature);
      await this.updateCapability('target_temperature', device.target);
      await this.updateCapability(BATTERY_ALARM, device.batteryAlarm);
      await this.updateHeatingActivity(device.activity);
      if (device.programMode === this.requestedProgramMode || Date.now() >= this.programModeDeadline) {
        this.programModeDeadline = 0;
        await this.updateCapability(PROGRAM_MODE, device.programMode);
      }
      if (!this.getAvailable()) await this.setAvailable();
    } catch (error) {
      if (this.deleted || latestWrite !== this.writeQueue) return;
      const message = this.driver.errorMessage(error.code);
      const wasAvailable = this.getAvailable();
      await this.setUnavailable(message);
      if (wasAvailable) this.triggerFlow('watts_thermostat_unavailable', { reason: message });
      throw new Error(message);
    }
    const offline = await connection;
    if (this.deleted || latestWrite !== this.writeQueue) return;
    if (offline !== null) this.gatewayOffline = offline;
    const warning = [
      this.gatewayOffline && this.homey.__('gatewayWarning'),
      temperatureUnchanged && this.homey.__('temperatureUnchangedWarning'),
    ].filter(Boolean).join(' ');
    if (this.activeWarning === warning) return;
    if (warning) await this.setWarning(warning);
    else await this.unsetWarning();
    this.activeWarning = warning;
  }

  async checkTemperatureUnchanged(value) {
    if (!Number.isFinite(value)) return false;
    const now = Date.now();
    const previous = this.getStoreValue(TEMPERATURE_HISTORY);
    if (previous?.value !== value || !Number.isFinite(previous?.since) || previous.since > now) {
      await this.setStoreValue(TEMPERATURE_HISTORY, { value, since: now });
      return false;
    }
    const unchanged = now - previous.since >= TEMPERATURE_WARNING_MS;
    if (unchanged && !previous.reported) {
      await this.setStoreValue(TEMPERATURE_HISTORY, { ...previous, reported: true });
      this.triggerFlow('watts_temperature_unchanged', { temperature: value });
    }
    return unchanged;
  }

  async updateHeatingActivity(activity) {
    const previous = this.lastKnownActivity ?? this.getCapabilityValue(ACTIVITY);
    await this.updateCapability(ACTIVITY, activity);
    if (activity == null) return;
    this.lastKnownActivity = activity;
    if (previous == null) return;
    if (previous !== 'heating' && activity === 'heating') {
      this.triggerFlow('watts_heating_started');
    } else if (previous === 'heating' && activity !== 'heating') {
      this.triggerFlow('watts_heating_stopped');
    }
  }

  triggerFlow(id, tokens = {}) {
    if (this.deleted) return;
    this.homey.flow.getDeviceTriggerCard(id).trigger(this, tokens).catch(error => this.error(error.message));
  }

  async updateCapability(capability, value) {
    if (this.getCapabilityValue(capability) !== value) {
      await this.setCapabilityValue(capability, value);
    }
  }

  refreshAfterWrite() {
    this.clearWriteRefreshes();
    this.writeRefreshTimers = WRITE_REFRESH_DELAYS.map(delay =>
      this.homey.setTimeout(() => this.refresh().catch(error => this.error(error.message)), delay));
  }

  clearWriteRefreshes() {
    for (const timer of this.writeRefreshTimers ?? []) this.homey.clearTimeout(timer);
  }

  changeTemperature(value, relative = false) {
    return this.enqueueWrite(async () => {
      const { homeId, deviceId } = this.getData();
      const expectedProgramMode = Date.now() < this.programModeDeadline ? this.requestedProgramMode : null;
      const client = await this.getWattsClient();
      return client.setTemperature(homeId, deviceId, value, { relative, expectedProgramMode });
    });
  }

  startBoost(temperature, minutes) {
    return this.enqueueWrite(async () => {
      const { homeId, deviceId } = this.getData();
      const client = await this.getWattsClient();
      await client.startBoost(homeId, deviceId, temperature, minutes);
      this.programModeDeadline = 0;
    });
  }

  stopBoost() {
    return this.enqueueWrite(async () => {
      const { homeId, deviceId } = this.getData();
      const client = await this.getWattsClient();
      return client.stopBoost(homeId, deviceId);
    });
  }

  enqueueWrite(command) {
    this.pendingWrites++;
    const write = this.writeQueue.then(async () => {
      try {
        await command();
        this.refreshAfterWrite();
      } catch (error) {
        throw new Error(this.driver.errorMessage(error.code));
      } finally {
        this.pendingWrites--;
      }
    });
    this.writeQueue = write.catch(() => {});
    return write;
  }

  async onUninit() {
    this.deleted = true;
    this.clearWriteRefreshes();
  }
};
