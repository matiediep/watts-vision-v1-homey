'use strict';

module.exports = {
  async getConfiguration({ homey }) {
    return homey.app.getPublicConfiguration();
  },
  async saveConfiguration({ homey, body }) {
    return homey.app.saveConfiguration(body ?? {});
  },
};
