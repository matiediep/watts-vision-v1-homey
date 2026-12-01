'use strict';

const postForm = require('./post-form');

const AUTH_URL = 'https://auth.smarthome.wattselectronics.com/realms/watts/protocol/openid-connect/token';
const API_URL = 'https://smarthome.wattselectronics.com/api/v0.1/human/';
const GATEWAY_CACHE_MS = 30_000;
const GATEWAY_STALE_SECONDS = 60;
const PROGRAM_MODE = 'watts_program_mode';
const EMPTY_HOLIDAY_DATE = '2014-01-01 00:00:00';
const PROGRAM_MODES = new Map([
  ['comfort', '0'],
  ['off', '1'],
  ['defrost', '2'],
  ['eco', '3'],
  ['schedule', '13'],
]);
const PROGRAM_MODE_NAMES = new Map(Array.from(PROGRAM_MODES, ([name, code]) => [code, name]));
PROGRAM_MODE_NAMES.set('8', 'schedule');
PROGRAM_MODE_NAMES.set('11', 'schedule');
const SETPOINT_FIELDS = {
  0: 'consigne_confort',
  8: 'consigne_confort',
  2: 'consigne_hg',
  3: 'consigne_eco',
  11: 'consigne_eco',
  4: 'consigne_boost',
  16: 'consigne_boost',
  15: 'consigne_manuel',
};

class WattsError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function toCelsius(value) {
  if (value == null || String(value).trim() === '') return null;
  const raw = Number(value);
  if (!Number.isInteger(raw) || raw === 0) return null;
  const temperature = Math.trunc(5 * (raw - 320) / 9) / 10;
  return temperature > -60 && temperature < 100 ? temperature : null;
}

function batteryAlarm(errorCode) {
  switch (String(errorCode)) {
    case '1':
      return true;
    case '0':
    case '2':
    case '3':
    case '4':
      return false;
    default:
      return null;
  }
}

function thermostats(home) {
  if (!Array.isArray(home?.zones)) throw new WattsError('response');
  return home.zones.flatMap(zone => (zone.devices || []).flatMap(device => {
    if (!device?.id_device || device.temperature_air == null) return [];
    const temperature = toCelsius(device.temperature_air);
    const mode = String(device.gv_mode);
    const field = Object.hasOwn(SETPOINT_FIELDS, mode) ? SETPOINT_FIELDS[mode] : null;
    if (!field && !PROGRAM_MODE_NAMES.has(mode)) return [];
    return [{
      id: String(device.id_device),
      name: String(zone.zone_label || device.nom_appareil || 'Watts'),
      temperature,
      target: field ? toCelsius(device[field]) : mode === '13' ? toCelsius(device.consigne_manuel) : null,
      mode,
      programMode: PROGRAM_MODE_NAMES.get(mode) ?? null,
      batteryAlarm: batteryAlarm(device.error_code),
      activity: climateActivity(device),
    }];
  }));
}

function climateActivity(device) {
  const active = String(device.heating_up);
  if (active === '0') return 'idle';
  if (active !== '1') return null;
  const mode = String(device.heat_cool);
  if (mode === '0') return 'heating';
  if (mode === '1') return 'cooling';
  return null;
}

class WattsClient {
  constructor(username, refreshToken, request = postForm) {
    this.username = username;
    this.refreshToken = refreshToken;
    this.request = request;
    this.homeReads = new Map();
    this.gatewayChecks = new Map();
  }

  async post(url, form, token) {
    try {
      return await this.request(url, form, token);
    } catch {
      throw new WattsError('connection');
    }
  }

  async getToken() {
    if (this.token && this.tokenExpiresAt > Date.now()) return this.token;
    if (!this.loginRequest) {
      this.loginRequest = this.refreshAccessToken().finally(() => { this.loginRequest = null; });
    }
    return this.loginRequest;
  }

  async signIn(password) {
    const form = { grant_type: 'password', username: this.username, password };
    const body = await this.requestToken({ ...form, scope: 'offline_access' }, 'credentials');
    this.setTokens(body?.error === 'invalid_scope'
      ? await this.requestToken(form, 'credentials')
      : body);
  }

  async refreshAccessToken() {
    const previous = this.refreshToken;
    if (!previous) throw new WattsError('reauthenticate');
    try {
      const body = await this.requestToken({ grant_type: 'refresh_token', refresh_token: previous }, 'reauthenticate');
      return this.setTokens(body, previous);
    } catch (error) {
      if (error.code === 'reauthenticate') {
        this.onRefreshToken?.(previous, null);
        this.refreshToken = null;
        this.token = null;
      }
      throw error;
    }
  }

  async requestToken(form, authenticationError) {
    const { status, ok, body } = await this.post(AUTH_URL, { ...form, client_id: 'app-front' });
    if (body?.error === 'invalid_grant' || status === 401) throw new WattsError(authenticationError);
    if (form.scope && body?.error === 'invalid_scope') return body;
    if (!ok || typeof body?.access_token !== 'string' || !body.access_token) throw new WattsError('connection');
    return body;
  }

  setTokens(body, previous) {
    const refreshToken = body.refresh_token ?? previous;
    if (typeof refreshToken !== 'string' || !refreshToken) throw new WattsError('refreshUnsupported');
    if (previous && refreshToken !== previous) this.onRefreshToken?.(previous, refreshToken);
    this.refreshToken = refreshToken;
    this.token = body.access_token;
    this.tokenExpiresAt = Date.now() + Math.max(0, (Number(body.expires_in) || 60) - 15) * 1000;
    return this.token;
  }

  async call(path, form, includeToken = false, expectedCode) {
    const send = token => this.post(API_URL + path, includeToken ? { ...form, token } : form, token);
    const token = await this.getToken();
    let response = await send(token);
    if (response.status === 401) {
      if (this.token === token) this.token = null;
      response = await send(await this.getToken());
    }
    if (!response.ok) throw new WattsError('connection');
    const code = String(response.body?.code?.key);
    if (expectedCode ? code !== expectedCode : !code.startsWith('OK')) throw new WattsError('response');
    return response.body.data;
  }

  async listHomes() {
    const data = await this.call('user/read/', {
      Token: 'true', email: this.username, lang: 'nl_NL',
    });
    if (!Array.isArray(data?.smarthomes)) throw new WattsError('response');
    return data.smarthomes.filter(home => home?.smarthome_id).map(home => ({
      id: String(home.smarthome_id),
      name: typeof home.label === 'string' ? home.label : '',
    }));
  }

  async listThermostats(homeId) {
    if (!this.homeReads.has(homeId)) {
      const read = this.call('smarthome/read/', { Token: 'true', smarthome_id: homeId, lang: 'en_US' })
        .then(thermostats).finally(() => this.homeReads.delete(homeId));
      this.homeReads.set(homeId, read);
    }
    return this.homeReads.get(homeId);
  }

  async getThermostat(homeId, deviceId) {
    const device = (await this.listThermostats(homeId)).find(entry => entry.id === deviceId);
    if (!device) throw new WattsError('missing');
    return device;
  }

  async setTemperature(homeId, deviceId, celsius, { expectedProgramMode, relative = false } = {}) {
    const device = await this.getThermostat(homeId, deviceId);
    if (expectedProgramMode && device.programMode !== expectedProgramMode) {
      throw new WattsError('pending');
    }
    const field = SETPOINT_FIELDS[device.mode];
    if (!field || field === 'consigne_boost') throw new WattsError('mode');
    if (relative && device.target === null) throw new WattsError('target');
    const temperature = relative ? device.target + celsius : celsius;
    const value = encodeTemperature(temperature);
    await this.pushDeviceCommand(homeId, deviceId, {
      nv_mode: '0',
      time_boost: '0',
      gv_mode: device.mode,
      [field]: value,
      consigne_manuel: value,
    });
  }

  async setProgramMode(homeId, deviceId, programMode) {
    const mode = PROGRAM_MODES.get(programMode);
    if (!mode) throw new WattsError('program');
    await this.getThermostat(homeId, deviceId);
    await this.pushDeviceCommand(homeId, deviceId, {
      gv_mode: mode,
      nv_mode: mode,
      time_boost: '0',
    });
  }

  async startBoost(homeId, deviceId, celsius, minutes) {
    const value = encodeTemperature(celsius);
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440) throw new WattsError('boostDuration');
    await this.getThermostat(homeId, deviceId);
    await this.pushDeviceCommand(homeId, deviceId, {
      gv_mode: '4', nv_mode: '4', time_boost: String(minutes * 60),
      consigne_boost: value, consigne_manuel: value,
    });
  }

  async stopBoost(homeId, deviceId) {
    const device = await this.getThermostat(homeId, deviceId);
    if (device.mode === '4' || device.mode === '16') {
      await this.pushDeviceCommand(homeId, deviceId, { time_boost: '0' });
    }
  }

  async changeHoliday(homeId, holiday) {
    const mode = holiday && PROGRAM_MODES.get(holiday.mode);
    if (holiday && !mode) throw new WattsError('program');
    const home = { smarthome_id: homeId, lang: 'en_GB' };
    if (await this.isGatewayOffline(homeId, true)) throw new WattsError('gatewayOffline');

    const enabled = holiday ? '1' : '0';
    try {
      await this.call('smarthome/edit/', {
        ...home,
        holiday_start: holiday?.start ?? EMPTY_HOLIDAY_DATE,
        holiday_end: holiday?.end ?? EMPTY_HOLIDAY_DATE,
        holiday_mode: enabled,
      }, true, 'OK_SET');
      if (holiday) await this.call('smarthome/edit_mode/', {
        ...home, smarthome_mode_type_id: '2', bundle_code: 'C', num_mode: mode,
      }, true, 'OK_SET');
      await this.call('query/push/', {
        ...home, context: '2', peremption: '3600000',
        'query[general_mode]': holiday ? '0' : '1',
        'query[holiday_mode]': enabled,
      }, true, 'OK_SET');
    } catch {
      throw new WattsError('holidayIncomplete');
    }
  }

  isGatewayOffline(homeId, fresh = false) {
    const cached = this.gatewayChecks.get(homeId);
    if (cached && (!fresh || cached.pending) && Date.now() < cached.expiresAt) return cached.result;
    const check = { pending: true, expiresAt: Date.now() + GATEWAY_CACHE_MS };
    check.result = this.call('sandbox/check_last_connexion/', {
      smarthome_id: homeId, lang: 'en_GB',
    }, true, 'OK').then(data => {
      const seconds = Number(data?.diff);
      if (data?.diff == null || !Number.isFinite(seconds)) throw new WattsError('response');
      return seconds > GATEWAY_STALE_SECONDS;
    }).finally(() => { check.pending = false; });
    this.gatewayChecks.set(homeId, check);
    return check.result;
  }

  async pushDeviceCommand(homeId, deviceId, command) {
    const fields = Object.fromEntries(Object.entries(command).map(([key, value]) => [`query[${key}]`, value]));
    await this.call('query/push/', {
      context: '1',
      lang: 'en_GB',
      peremption: '15000',
      smarthome_id: homeId,
      'query[id_device]': deviceId,
      ...fields,
    }, true);
  }
}

function encodeTemperature(celsius) {
  if (!Number.isFinite(celsius) || celsius < 5 || celsius > 35) throw new WattsError('range');
  return String(Math.round((celsius * 9 / 5 + 32) * 10));
}

module.exports = { WattsClient, WattsError, PROGRAM_MODE };
