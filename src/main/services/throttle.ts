import { Transform, TransformCallback } from 'stream';

/**
 * Dynamic token-bucket bandwidth throttling Transform stream.
 * Reads `getLimitKBps()` on every chunk so Settings changes take effect mid-download!
 */
export class BandwidthThrottleStream extends Transform {
  private getLimitKBps: () => number;
  private bytesInWindow = 0;
  private windowStart = Date.now();

  constructor(getLimitKBps: () => number) {
    super();
    this.getLimitKBps = getLimitKBps;
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
    const limitKBps = this.getLimitKBps();
    if (!limitKBps || limitKBps <= 0) {
      callback(null, chunk);
      return;
    }

    const limitBytesPerSec = limitKBps * 1024;
    const now = Date.now();
    const elapsedMs = now - this.windowStart;

    if (elapsedMs >= 1000) {
      this.bytesInWindow = 0;
      this.windowStart = now;
    }

    this.bytesInWindow += chunk.length;
    if (this.bytesInWindow <= limitBytesPerSec) {
      callback(null, chunk);
      return;
    }

    const expectedMs = (this.bytesInWindow / limitBytesPerSec) * 1000;
    const delayMs = Math.max(10, Math.min(1500, Math.ceil(expectedMs - elapsedMs)));

    setTimeout(() => {
      this.windowStart = Date.now();
      this.bytesInWindow = 0;
      callback(null, chunk);
    }, delayMs);
  }
}
