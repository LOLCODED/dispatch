import { hostOrigin } from '../host-access.mjs';
import { InputError } from '../engine.mjs';

const timeoutMs = 20_000;
// Failures from before a connection existed. After any other one the server may have received the request.
const neverConnected = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

// Calls another device. A redirect could carry the device token elsewhere, so none is followed.
export class SyncRemote {
  constructor({ origin, token, profile }, send = fetch) {
    this.origin = hostOrigin(origin).origin;
    this.token = token;
    this.profile = profile;
    this.send = send;
  }
  async call(path, data) {
    let response;
    try {
      response = await this.send(`${this.origin}/api/sync/${path}`, {
        method: data ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
        headers: { ...(data && { 'content-type': 'application/json' }), ...(this.token && { authorization: `Bearer ${this.token}` }), ...(this.profile && { 'x-dispatch-profile': this.profile }) }, ...(data && { body: JSON.stringify(data) }),
      });
    } catch (error) { throw this.unreachable(error); }
    return this.read(response);
  }
  unreachable(error) { return Object.assign(new InputError(`Could not reach ${new URL(this.origin).host}. Check the address and your network.`, 502), { unreachable: true, unsent: neverConnected.has(error?.cause?.code) }); }
  async read(response) {
    const result = await response.json().catch(() => null);
    if (response.ok && result) return result;
    throw Object.assign(new InputError(result?.error ?? 'That device gave an unexpected reply.', [401, 403, 409, 429].includes(response.status) ? response.status : 502), { revoked: response.status === 401 && Boolean(result?.error), unsupported: response.status === 404, refused: response.status < 500 });
  }
  // One request of a page about a chat there, whose answer may keep coming for as long as the page is open.
  async visit(path, options) {
    const headers = { ...options.headers, authorization: `Bearer ${this.token}`, ...(this.profile && { 'x-dispatch-profile': this.profile }) };
    try { return await this.send(`${this.origin}/api/sync/there${path}`, { ...options, headers, redirect: 'error' }); } catch (error) {
      throw this.unreachable(error);
    }
  }
  async post(path, input) { return this.read(await this.visit(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })); }
  pair(input) { return this.call('pair', input); }
  ask(input) { return this.call('ask', input); }
  asked() { return this.call('asked'); }
  push(records) { return this.call('push', { records }); }
  changes(since) { return this.call(`changes?since=${since}`); }
  erase() { return this.call('erase', {}); }
}
