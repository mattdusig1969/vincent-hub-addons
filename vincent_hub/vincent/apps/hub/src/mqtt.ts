/**
 * A small MQTT 3.1.1 client over TLS with a client certificate: just what the remote-access connector needs to talk to
 * AWS IoT Core (connect, subscribe, publish at QoS 0/1, receive QoS 0/1, keep-alive). No library, like the rest of the hub.
 *
 * One connection per instance; when it drops, `onClose` is called once and the owner decides when to connect again.
 * Always a clean session: the broker keeps nothing for us while we are away, so no stale command is ever delivered
 * after a reconnect.
 */
import { connect as tlsConnect, type TLSSocket } from "node:tls";

export interface MqttOptions {
  host: string; port?: number; clientId: string; key: string; cert: string; ca?: string;
  keepalive?: number; /** Seconds to wait for the broker to accept us. */ connectTimeout?: number;
}
export interface Incoming { topic: string; payload: Buffer; qos: number; ack: () => void }

const str = (s: string) => { const b = Buffer.from(s, "utf8"); const l = Buffer.alloc(2); l.writeUInt16BE(b.length); return Buffer.concat([l, b]); };
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
function varint(n: number): Buffer {
  const out: number[] = [];
  do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 0x80; out.push(d); } while (n > 0);
  return Buffer.from(out);
}
const packet = (head: number, ...parts: Buffer[]) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([head]), varint(body.length), body]); };

export class Mqtt {
  onMessage: (m: Incoming) => void = () => {};
  onClose: (why: string) => void = () => {};
  connected = false;
  private sock?: TLSSocket;
  private buf = Buffer.alloc(0);
  private nextId = 1;
  private waiting = new Map<number, { ok: () => void; fail: (e: Error) => void; timer: NodeJS.Timeout }>();
  private ping?: NodeJS.Timeout;
  private lastOut = 0;
  private pingSent = 0;
  private closed = false;

  private o: MqttOptions;
  constructor(o: MqttOptions) { this.o = o; }

  /** Resolves once the broker has accepted the connection. */
  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const keepalive = this.o.keepalive ?? 60;
      let settled = false;
      const fail = (why: string) => { if (!settled) { settled = true; reject(new Error(why)); } this.close(why); };
      const timer = setTimeout(() => fail("the broker did not answer in time"), (this.o.connectTimeout ?? 15) * 1000);
      const s = tlsConnect({ host: this.o.host, port: this.o.port ?? 8883, servername: this.o.host, key: this.o.key, cert: this.o.cert, ...(this.o.ca ? { ca: this.o.ca } : {}), minVersion: "TLSv1.2" });
      this.sock = s;
      s.setNoDelay(true);
      s.on("secureConnect", () => {
        const flags = 0x02; // clean session
        this.write(packet(0x10, str("MQTT"), Buffer.from([4, flags]), u16(keepalive), str(this.o.clientId)));
      });
      s.on("data", (d) => {
        this.buf = Buffer.concat([this.buf, d]);
        try { this.drain((ok, rc) => { clearTimeout(timer); if (settled) return; settled = true; if (ok) { this.connected = true; this.startPing(keepalive); resolve(); } else fail(`the broker refused the connection (${rc})`); }); }
        catch (e) { fail(`bad data from the broker: ${(e as Error).message}`); }
      });
      s.on("error", (e) => { clearTimeout(timer); fail(e.message); });
      s.on("close", () => { clearTimeout(timer); fail("connection closed"); });
    });
  }

  private drain(onConnack: (ok: boolean, rc: number) => void): void {
    for (;;) {
      if (this.buf.length < 2) return;
      let len = 0, mul = 1, i = 1, b: number;
      do { if (i >= this.buf.length) return; b = this.buf[i++]; len += (b & 0x7f) * mul; mul *= 128; if (mul > 128 ** 4) throw new Error("length"); } while (b & 0x80);
      if (this.buf.length < i + len) return;
      const head = this.buf[0], body = this.buf.subarray(i, i + len);
      this.buf = this.buf.subarray(i + len);
      const type = head >> 4;
      if (type === 2) onConnack(body[1] === 0, body[1]);
      else if (type === 4 || type === 9) { // PUBACK, SUBACK
        const id = body.readUInt16BE(0), w = this.waiting.get(id);
        if (w) { clearTimeout(w.timer); this.waiting.delete(id); if (type === 9 && body[2] === 0x80) w.fail(new Error("subscription refused")); else w.ok(); }
      } else if (type === 13) this.pingSent = 0; // PINGRESP
      else if (type === 3) { // PUBLISH
        const qos = (head >> 1) & 3, tl = body.readUInt16BE(0), topic = body.subarray(2, 2 + tl).toString("utf8");
        let at = 2 + tl, id = 0;
        if (qos > 0) { id = body.readUInt16BE(at); at += 2; }
        const payload = Buffer.from(body.subarray(at));
        let acked = false;
        const ack = () => { if (!acked && qos === 1) { acked = true; this.write(packet(0x40, u16(id))); } };
        try { this.onMessage({ topic, payload, qos, ack }); } catch (e) { console.log(`[mqtt] a message was not handled: ${(e as Error).message}`); }
      }
    }
  }

  private startPing(keepalive: number): void {
    this.ping = setInterval(() => {
      if (this.pingSent && Date.now() - this.pingSent > 15_000) return this.close("the broker stopped answering");
      if (Date.now() - this.lastOut > keepalive * 750 && !this.pingSent) { this.pingSent = Date.now(); this.write(Buffer.from([0xc0, 0])); }
    }, 5000);
  }

  private write(b: Buffer): void { this.lastOut = Date.now(); this.sock?.write(b); }
  private id(): number { const id = this.nextId; this.nextId = this.nextId >= 65535 ? 1 : this.nextId + 1; return id; }
  private await(id: number, what: string): Promise<void> {
    return new Promise((ok, fail) => this.waiting.set(id, { ok, fail, timer: setTimeout(() => { this.waiting.delete(id); fail(new Error(`${what} not acknowledged`)); }, 10_000) }));
  }

  subscribe(topic: string, qos: 0 | 1 = 1): Promise<void> {
    if (!this.connected) return Promise.reject(new Error("not connected"));
    const id = this.id();
    this.write(packet(0x82, u16(id), str(topic), Buffer.from([qos])));
    return this.await(id, "subscription");
  }

  /** Never retained. QoS 1 resolves when the broker has it. */
  publish(topic: string, payload: string | Buffer, qos: 0 | 1 = 1): Promise<void> {
    if (!this.connected) return Promise.reject(new Error("not connected"));
    const data = typeof payload === "string" ? Buffer.from(payload, "utf8") : payload;
    if (qos === 0) { this.write(packet(0x30, str(topic), data)); return Promise.resolve(); }
    const id = this.id();
    this.write(packet(0x32, str(topic), u16(id), data));
    return this.await(id, "publish");
  }

  close(why = "closed"): void {
    if (this.closed) return;
    this.closed = true;
    const was = this.connected;
    this.connected = false;
    clearInterval(this.ping);
    for (const w of this.waiting.values()) { clearTimeout(w.timer); w.fail(new Error(why)); }
    this.waiting.clear();
    try { if (was) this.sock?.write(Buffer.from([0xe0, 0])); } catch { /* gone */ }
    this.sock?.destroy();
    this.onClose(why);
  }
}
