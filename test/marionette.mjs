import net from 'node:net';
import { once } from 'node:events';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class Marionette {
  constructor(port) {
    this.port = port;
    this.buffer = Buffer.alloc(0);
    this.queue = [];
    this.waiters = [];
    this.nextId = 1;
  }

  async connect(timeout = 8000) {
    this.socket = net.createConnection({ host: '127.0.0.1', port: this.port });
    this.socket.on('error', (error) => {
      for (const waiter of this.waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(error);
      }
    });
    await once(this.socket, 'connect');
    this.socket.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.pump();
    });
    const hello = await this.readMessage(timeout);
    if (!hello || hello.applicationType !== 'gecko' || hello.marionetteProtocol !== 3) {
      throw new Error('Unexpected Marionette hello: ' + JSON.stringify(hello));
    }
    return hello;
  }

  write(object) {
    const json = JSON.stringify(object);
    const length = Buffer.byteLength(json, 'utf8');
    this.socket.write(Buffer.concat([
      Buffer.from(length + ':', 'ascii'),
      Buffer.from(json, 'utf8')
    ]));
  }

  pump() {
    for (;;) {
      const colon = this.buffer.indexOf(0x3a);
      if (colon < 0) return;
      const length = Number(this.buffer.toString('ascii', 0, colon));
      if (!Number.isFinite(length) || length < 1) {
        this.buffer = Buffer.alloc(0);
        return;
      }
      const start = colon + 1;
      if (this.buffer.length < start + length) return;
      const raw = this.buffer.toString('utf8', start, start + length);
      this.buffer = this.buffer.subarray(start + length);
      let message;
      try { message = JSON.parse(raw); } catch (e) { continue; }
      const waiter = this.waiters.shift();
      if (waiter) {
        clearTimeout(waiter.timer);
        waiter.resolve(message);
      } else {
        this.queue.push(message);
      }
    }
  }

  readMessage(timeout = 60000) {
    if (this.queue.length) return Promise.resolve(this.queue.shift());
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(new Error('Marionette read timeout'));
      }, timeout);
      this.waiters.push(waiter);
      this.pump();
    });
  }

  async send(name, parameters = {}, timeout = 60000) {
    const id = this.nextId++;
    this.write([0, id, name, parameters]);
    const deadline = Date.now() + timeout;
    for (;;) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('Marionette command timeout: ' + name);
      const message = await this.readMessage(remaining);
      if (!Array.isArray(message) || message[0] !== 1 || message[1] !== id) continue;
      const error = message[2];
      if (error) {
        const err = new Error(error.message || error.error || name);
        err.details = error;
        throw err;
      }
      return message[3];
    }
  }

  async command(name, parameters = {}, timeout = 60000) {
    const response = await this.send(name, parameters, timeout);
    if (response && typeof response === 'object' && 'value' in response) return response.value;
    return response;
  }

  async script(script, args = [], timeout = 60000) {
    return this.command('WebDriver:ExecuteScript', { script, args }, timeout);
  }

  async waitForScript(script, args = [], timeout = 10000, interval = 120) {
    const deadline = Date.now() + timeout;
    let last;
    while (Date.now() < deadline) {
      last = await this.script(script, args);
      if (last) return last;
      await sleep(interval);
    }
    return last;
  }

  async pressKey(value) {
    await this.command('WebDriver:PerformActions', {
      actions: [{
        type: 'key',
        id: 'keyboard',
        actions: [
          { type: 'keyDown', value },
          { type: 'keyUp', value }
        ]
      }]
    });
    await this.command('WebDriver:ReleaseActions');
  }

  async pressCombo(modifier, value) {
    await this.command('WebDriver:PerformActions', {
      actions: [{
        type: 'key',
        id: 'keyboard',
        actions: [
          { type: 'keyDown', value: modifier },
          { type: 'keyDown', value },
          { type: 'keyUp', value },
          { type: 'keyUp', value: modifier }
        ]
      }]
    });
    await this.command('WebDriver:ReleaseActions');
  }

  close() {
    try { this.socket.end(); } catch (e) {}
  }
}

export { sleep };
