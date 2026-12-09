// Leitor de código de barras pela câmera (EAN-13 do ISBN)
import { ehCodigoDeLivro } from './isbn.js';

let detectorPromise;
async function detector() {
  if (detectorPromise) return detectorPromise;
  detectorPromise = (async () => {
    const formats = ['ean_13', 'ean_8', 'upc_a'];
    if ('BarcodeDetector' in window) {
      try {
        const sup = await window.BarcodeDetector.getSupportedFormats();
        if (sup.includes('ean_13')) return new window.BarcodeDetector({ formats });
      } catch {}
    }
    const api = window.BarcodeDetectionAPI;
    api.prepareZXingModule({
      overrides: {
        locateFile: (path, prefix) => (path.endsWith('.wasm') ? new URL('../vendor/' + path, import.meta.url).href : prefix + path),
      },
    });
    return new api.BarcodeDetector({ formats });
  })();
  return detectorPromise;
}

export class Leitor {
  constructor(video, aoLer) {
    this.video = video;
    this.aoLer = aoLer;
    this.ativo = false;
    this.ultimo = { codigo: null, t: 0 };
    this.pausado = false;
  }

  async iniciar() {
    const det = await detector();
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    this.video.srcObject = this.stream;
    this.video.setAttribute('playsinline', '');
    await this.video.play();
    this.track = this.stream.getVideoTracks()[0];
    try {
      await this.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
    } catch {}
    this.ativo = true;
    const loop = async () => {
      if (!this.ativo) return;
      if (!this.pausado && this.video.readyState >= 2) {
        try {
          const cods = await det.detect(this.video);
          for (const c of cods) {
            const v = (c.rawValue || '').replace(/\D/g, '');
            const agora = Date.now();
            if (!ehCodigoDeLivro(v)) continue;
            if (v === this.ultimo.codigo && agora - this.ultimo.t < 4000) continue;
            this.ultimo = { codigo: v, t: agora };
            bip();
            this.aoLer(v);
            break;
          }
        } catch {}
      }
      setTimeout(loop, 120);
    };
    loop();
  }

  temLanterna() {
    return !!this.track?.getCapabilities?.().torch;
  }

  async lanterna(ligar) {
    try {
      await this.track.applyConstraints({ advanced: [{ torch: ligar }] });
    } catch {}
  }

  parar() {
    this.ativo = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.video.srcObject = null;
  }
}

let ctx;
function bip() {
  try {
    navigator.vibrate?.(80);
    ctx ||= new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 1400;
    g.gain.value = 0.08;
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.09);
  } catch {}
}
