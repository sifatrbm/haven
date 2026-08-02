// Haven — QR code device sync.
//
// This is a *transport*, not new cryptography: it moves the exact same
// encrypted vault dump that "Export encrypted backup" produces, just via a
// sequence of QR codes shown on one device and scanned by the camera on
// another, instead of a file you'd otherwise AirDrop/email/copy over.
// Nothing here is decrypted until the receiving device's normal unlock flow
// runs — the QR frames themselves carry the same opaque {iv, data} blobs
// Haven_DB already stores. See js/crypto.js and js/db.js.
//
// Wire format per QR frame (plain text, everything after the chunk is
// base64 so '|' is a safe delimiter):
//   HVNQR1|<sessionId>|<gzFlag>|<index>|<total>|<base64Chunk>
//
// sessionId: 5-char random base36 tag so a stale/duplicate code left on
//   screen from a previous sync attempt can't get mixed into a new one.
// gzFlag: '1' if the payload was gzip-compressed before base64, else '0'.
// index/total: 0-based chunk position and total chunk count.
//
// Depends on the vendored js/vendor/qrcode-generator.js (encode) and
// js/vendor/jsQR.js (decode) — see js/vendor/ for attribution/licenses.
const Haven_QRSync = (() => {
  const MAGIC = 'HVNQR1';
  const CHUNK_CHARS = 800; // base64 chars per frame — tuned for a QR that's
                            // still comfortably scannable on a phone camera
  const FRAME_INTERVAL_MS = 550;
  const ECC_LEVEL = 'M';
  const LARGE_SYNC_FRAME_WARNING = 40; // above this, nudge toward file export

  function randomSessionId() {
    const bytes = crypto.getRandomValues(new Uint8Array(5));
    return Array.from(bytes, (b) => (b % 36).toString(36)).join('');
  }

  async function gzipCompress(bytes) {
    if (typeof CompressionStream === 'undefined') return null;
    const cs = new CompressionStream('gzip');
    const writer = cs.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const buf = await new Response(cs.readable).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function gzipDecompress(bytes) {
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const buf = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(buf);
  }

  // ---- sender: plain JSON string -> ordered list of QR frame strings ----
  async function buildFrames(jsonString) {
    const rawBytes = new TextEncoder().encode(jsonString);
    let gz = false;
    let bytes = rawBytes;
    try {
      const compressed = await gzipCompress(rawBytes);
      if (compressed && compressed.length < rawBytes.length) {
        bytes = compressed;
        gz = true;
      }
    } catch {
      // fall back to uncompressed — still correct, just more frames
    }
    const b64 = Haven_Crypto.toB64(bytes.buffer);
    const total = Math.max(1, Math.ceil(b64.length / CHUNK_CHARS));
    const sessionId = randomSessionId();
    const frames = [];
    for (let i = 0; i < total; i++) {
      const chunk = b64.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS);
      frames.push(`${MAGIC}|${sessionId}|${gz ? '1' : '0'}|${i}|${total}|${chunk}`);
    }
    return { sessionId, total, frames, isLarge: total > LARGE_SYNC_FRAME_WARNING };
  }

  function renderQRToCanvas(text, canvas, opts = {}) {
    const qr = qrcode(0, ECC_LEVEL);
    qr.addData(text);
    qr.make();
    const count = qr.getModuleCount();
    const quiet = 4; // modules of white margin, per spec recommendation
    const cellPx = opts.cellPx || Math.max(3, Math.floor((opts.targetPx || 320) / (count + quiet * 2)));
    const size = (count + quiet * 2) * cellPx;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#000000';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          ctx.fillRect((c + quiet) * cellPx, (r + quiet) * cellPx, cellPx, cellPx);
        }
      }
    }
    return { count, cellPx, size };
  }

  // ---- receiver: parse one decoded QR string ----
  function parseFrameText(text) {
    if (typeof text !== 'string' || !text.startsWith(MAGIC + '|')) return null;
    const parts = text.split('|');
    if (parts.length !== 6) return null;
    const [, sessionId, gzFlag, indexStr, totalStr, chunk] = parts;
    const index = parseInt(indexStr, 10);
    const total = parseInt(totalStr, 10);
    if (!sessionId || Number.isNaN(index) || Number.isNaN(total) || total <= 0 || index < 0 || index >= total || !chunk) {
      return null;
    }
    return { sessionId, gz: gzFlag === '1', index, total, chunk };
  }

  // Stateful accumulator used while scanning frames one at a time.
  class Receiver {
    constructor() {
      this.reset();
    }
    reset() {
      this.sessionId = null;
      this.total = 0;
      this.gz = false;
      this.chunks = new Map();
    }
    // Returns { accepted, sessionId, received, total, complete, resetToNewSession }
    feed(text) {
      const parsed = parseFrameText(text);
      if (!parsed) return { accepted: false };
      let resetToNewSession = false;
      if (this.sessionId && this.sessionId !== parsed.sessionId) {
        this.reset();
        resetToNewSession = true;
      }
      this.sessionId = parsed.sessionId;
      this.total = parsed.total;
      this.gz = parsed.gz;
      this.chunks.set(parsed.index, parsed.chunk);
      return {
        accepted: true,
        sessionId: this.sessionId,
        received: this.chunks.size,
        total: this.total,
        complete: this.chunks.size === this.total,
        resetToNewSession,
      };
    }
    async assemble() {
      if (this.chunks.size !== this.total) throw new Error('Sync code incomplete');
      let b64 = '';
      for (let i = 0; i < this.total; i++) {
        const part = this.chunks.get(i);
        if (part === undefined) throw new Error(`Missing chunk ${i}`);
        b64 += part;
      }
      let bytes = new Uint8Array(Haven_Crypto.fromB64(b64));
      if (this.gz) bytes = await gzipDecompress(bytes);
      const jsonString = new TextDecoder().decode(bytes);
      return JSON.parse(jsonString);
    }
  }

  // ---- camera loop (browser only — uses getUserMedia/video/canvas) ----
  function startScanning({ video, canvas, onProgress, onComplete, onError }) {
    const receiver = new Receiver();
    let stream = null;
    let rafId = null;
    let stopped = false;

    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
      .then((s) => {
        if (stopped) { s.getTracks().forEach((t) => t.stop()); return; }
        stream = s;
        video.srcObject = stream;
        video.setAttribute('playsinline', 'true');
        return video.play();
      })
      .then(() => { if (!stopped) tick(); })
      .catch((err) => { if (!stopped) onError(err); });

    function tick() {
      if (stopped) return;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth > 0) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        let imageData;
        try {
          imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        } catch {
          imageData = null;
        }
        if (imageData) {
          const code = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: 'attemptBoth' });
          if (code && code.data) {
            const status = receiver.feed(code.data);
            if (status.accepted) {
              onProgress(status);
              if (status.complete) {
                receiver.assemble().then((parsed) => {
                  stopScanning();
                  onComplete(parsed);
                }).catch((err) => onError(err));
                return;
              }
            }
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    }

    function stopScanning() {
      stopped = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) stream.getTracks().forEach((t) => t.stop());
    }

    return { stop: stopScanning };
  }

  return {
    MAGIC,
    FRAME_INTERVAL_MS,
    LARGE_SYNC_FRAME_WARNING,
    buildFrames,
    renderQRToCanvas,
    parseFrameText,
    Receiver,
    startScanning,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Haven_QRSync;
