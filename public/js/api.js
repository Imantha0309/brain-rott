const BASE = '/api';

export class RequestError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export function isOnline() {
  return navigator.onLine !== false;
}

async function request(path, { method = 'GET', body, timeout = 7000 } = {}) {
  if (!isOnline()) {
    throw new RequestError(0, 'offline', 'Server is away. Using today from this browser.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const options = {
    method,
    signal: controller.signal,
    headers: { Accept: 'application/json' },
  };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  try {
    const response = await fetch(`${BASE}${path}`, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = data.error || {};
      throw new RequestError(
        response.status,
        error.code || 'request_failed',
        error.message || 'That did not work. Try again.',
        error.fields,
      );
    }
    return data;
  } catch (error) {
    if (error instanceof RequestError) throw error;
    if (error.name === 'AbortError') {
      throw new RequestError(0, 'timeout', 'Server took too long. Try again.');
    }
    throw new RequestError(0, 'network', 'Server is away. Using today from this browser.');
  } finally {
    clearTimeout(timer);
  }
}

export const get = (path) => request(path);
export const post = (path, body) => request(path, { method: 'POST', body });
export const patch = (path, body) => request(path, { method: 'PATCH', body });
export const put = (path, body) => request(path, { method: 'PUT', body });
export const del = (path) => request(path, { method: 'DELETE' });
