'use strict';

const https = require('node:https');

function postForm(url, form, token) {
  const payload = new URLSearchParams(form).toString();
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/x-www-form-urlencoded',
    'Content-Length': Buffer.byteLength(payload),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  return new Promise((resolve, reject) => {
    const request = https.request(url, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(12_000),
    }, response => {
      response.once('error', reject);
      response.setEncoding('utf8');
      let text = '';
      response.on('data', chunk => { text += chunk; });
      response.once('end', () => {
        let body = null;
        try {
          body = JSON.parse(text);
        } catch {
          // The caller still needs the HTTP status for authentication and error handling.
        }
        const status = response.statusCode;
        resolve({ status, ok: status >= 200 && status < 300, body });
      });
    });
    request.once('error', reject);
    request.end(payload);
  });
}

module.exports = postForm;
