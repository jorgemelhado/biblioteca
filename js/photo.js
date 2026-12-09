// Foto da capa: recorte com correção de perspectiva, redução de reflexo e realce
// OpenCV.js é carregado só quando o editor abre (arquivo grande, fica no cache depois)

let cvPromise;
export function carregarOpenCV() {
  if (cvPromise) return cvPromise;
  cvPromise = new Promise((ok) => {
    const s = document.createElement('script');
    s.src = new URL('../vendor/opencv.js', import.meta.url).href;
    s.async = true;
    // Não usar "await cv": o objeto do OpenCV é um "thenable" que resolve para si mesmo e trava a página
    s.onload = () => {
      const espera = setInterval(() => {
        const cv = window.cv;
        if (cv && cv.Mat && cv.imread) {
          clearInterval(espera);
          ok({ cv }); // embrulhado: resolver a Promise direto com o cv também travaria
        }
      }, 100);
    };
    s.onerror = () => { cvPromise = null; ok(null); };
    document.head.appendChild(s);
    setTimeout(() => ok(window.cv?.Mat ? { cv: window.cv } : null), 90000);
  });
  return cvPromise;
}

// ---------- utilidades de canvas ----------
function novoCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.round(w);
  c.height = Math.round(h);
  return c;
}

export async function arquivoParaCanvas(file, maxLado = 1600) {
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bmp = await new Promise((ok, err) => {
      const img = new Image();
      img.onload = () => ok(img);
      img.onerror = err;
      img.src = URL.createObjectURL(file);
    });
  }
  const w = bmp.width, h = bmp.height;
  const k = Math.min(1, maxLado / Math.max(w, h));
  const c = novoCanvas(w * k, h * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

function girar90(src) {
  const c = novoCanvas(src.height, src.width);
  const g = c.getContext('2d');
  g.translate(c.width, 0);
  g.rotate(Math.PI / 2);
  g.drawImage(src, 0, 0);
  return c;
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function ordenarCantos(pts) {
  // tl, tr, br, bl
  const s = [...pts].sort((a, b) => a.x + a.y - (b.x + b.y));
  const tl = s[0], br = s[3];
  const resto = [s[1], s[2]].sort((a, b) => a.y - a.x - (b.y - b.x));
  return [tl, resto[0], br, resto[1]];
}

function cantosPadrao(c) {
  const mx = c.width * 0.08, my = c.height * 0.08;
  return [
    { x: mx, y: my },
    { x: c.width - mx, y: my },
    { x: c.width - mx, y: c.height - my },
    { x: mx, y: c.height - my },
  ];
}

// ---------- detecção automática das bordas do livro ----------
// Tenta duas estratégias e fica com o melhor quadrilátero:
//  1) bordas (Canny)  2) separação do livro em relação à cor do fundo (amostrada nas margens da foto)
function quadDeContorno(cv, cont, areaImg, lixo) {
  const a = cv.contourArea(cont);
  if (a < areaImg * 0.12 || a > areaImg * 0.97) return null;
  const peri = cv.arcLength(cont, true);
  for (const eps of [0.015, 0.025, 0.04]) {
    const ap = new cv.Mat();
    lixo.push(ap);
    cv.approxPolyDP(cont, ap, eps * peri, true);
    if (ap.rows === 4 && cv.isContourConvex(ap)) {
      const pts = [];
      for (let j = 0; j < 4; j++) pts.push({ x: ap.data32S[j * 2], y: ap.data32S[j * 2 + 1] });
      return { pts, a, nota: a / areaImg + 0.15 };
    }
  }
  // sem 4 cantos claros: usa o retângulo girado mínimo, se o contorno for "cheio" o bastante
  const hull = new cv.Mat();
  lixo.push(hull);
  cv.convexHull(cont, hull);
  const ah = cv.contourArea(hull);
  const r = cv.minAreaRect(cont);
  const ar = r.size.width * r.size.height;
  if (ah / ar < 0.85) return null;
  return { pts: cv.RotatedRect.points(r).map((p) => ({ x: p.x, y: p.y })), a, nota: (a / areaImg) * (ah / ar) };
}

function melhorQuad(cv, binaria, areaImg, lixo) {
  const conts = new cv.MatVector(), hier = new cv.Mat();
  lixo.push(conts, hier);
  cv.findContours(binaria, conts, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
  let melhor = null;
  for (let i = 0; i < conts.size(); i++) {
    const c = conts.get(i);
    lixo.push(c);
    const q = quadDeContorno(cv, c, areaImg, lixo);
    if (q && (!melhor || q.nota > melhor.nota)) melhor = q;
  }
  return melhor;
}

export function detectarCantos(cv, canvas) {
  if (!cv) return null;
  const escala = 500 / Math.max(canvas.width, canvas.height);
  const lixo = [];
  const M = () => { const m = new cv.Mat(); lixo.push(m); return m; };
  try {
    const src = cv.imread(canvas); lixo.push(src);
    const peq = M();
    cv.resize(src, peq, new cv.Size(Math.round(canvas.width * escala), Math.round(canvas.height * escala)), 0, 0, cv.INTER_AREA);
    const rgb = M();
    cv.cvtColor(peq, rgb, cv.COLOR_RGBA2RGB);
    cv.GaussianBlur(rgb, rgb, new cv.Size(5, 5), 0);
    const areaImg = rgb.rows * rgb.cols;
    const candidatos = [];

    // 1) bordas
    const cinza = M(), bordas = M();
    cv.cvtColor(rgb, cinza, cv.COLOR_RGB2GRAY);
    cv.Canny(cinza, bordas, 50, 150);
    const k3 = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)); lixo.push(k3);
    cv.dilate(bordas, bordas, k3);
    candidatos.push(melhorQuad(cv, bordas, areaImg, lixo));

    // 2) diferença de cor em relação ao fundo
    const lab = M();
    cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
    const W = lab.cols, H = lab.rows, d = lab.data, m = Math.max(4, Math.round(Math.min(W, H) * 0.04));
    const amostras = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (x < m || y < m || x >= W - m || y >= H - m) { const i = (y * W + x) * 3; amostras.push([d[i], d[i + 1], d[i + 2]]); }
    }
    const med = [0, 1, 2].map((c) => { const v = amostras.map((a) => a[c]).sort((a, b) => a - b); return v[v.length >> 1]; });
    const dif = new cv.Mat(H, W, cv.CV_8UC1); lixo.push(dif);
    for (let i = 0, j = 0; j < W * H; i += 3, j++) {
      const dl = (d[i] - med[0]) * 0.6, da = d[i + 1] - med[1], db = d[i + 2] - med[2];
      dif.data[j] = Math.min(255, Math.sqrt(dl * dl + da * da + db * db) * 2);
    }
    const bin = M();
    cv.threshold(dif, bin, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
    const k9 = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(9, 9)); lixo.push(k9);
    cv.morphologyEx(bin, bin, cv.MORPH_CLOSE, k9);
    cv.morphologyEx(bin, bin, cv.MORPH_OPEN, k9);
    candidatos.push(melhorQuad(cv, bin, areaImg, lixo));

    const melhor = candidatos.filter(Boolean).sort((a, b) => b.nota - a.nota)[0];
    if (!melhor) return null;
    return ordenarCantos(melhor.pts.map((p) => ({ x: p.x / escala, y: p.y / escala })));
  } catch (e) {
    console.warn('detecção falhou', e);
    return null;
  } finally {
    lixo.forEach((x) => { try { x.delete(); } catch {} });
  }
}

// ---------- correção de perspectiva ----------
function resolver(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]];
    [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / A[i][i];
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
      b[r] -= f * b[i];
    }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c];
    x[i] = s / A[i][i];
  }
  return x;
}
function homografia(de, para) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = de[i], { x: u, y: v } = para[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  return [...resolver(A, b), 1];
}

export function endireitar(cv, src, cantos, maxLado = 1200) {
  const [tl, tr, br, bl] = cantos;
  let w = Math.max(dist(tl, tr), dist(bl, br));
  let h = Math.max(dist(tl, bl), dist(tr, br));
  const k = Math.min(1, maxLado / Math.max(w, h));
  w = Math.round(w * k); h = Math.round(h * k);
  const destino = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  const out = novoCanvas(w, h);
  if (cv) {
    const s = cv.imread(src), d = new cv.Mat();
    const a = cv.matFromArray(4, 1, cv.CV_32FC2, cantos.flatMap((p) => [p.x, p.y]));
    const b = cv.matFromArray(4, 1, cv.CV_32FC2, destino.flatMap((p) => [p.x, p.y]));
    const M = cv.getPerspectiveTransform(a, b);
    cv.warpPerspective(s, d, M, new cv.Size(w, h), cv.INTER_CUBIC, cv.BORDER_REPLICATE);
    cv.imshow(out, d);
    [s, d, a, b, M].forEach((x) => x.delete());
    return out;
  }
  // sem OpenCV: mapeamento inverso com interpolação bilinear
  const H = homografia(destino, cantos);
  const sd = src.getContext('2d').getImageData(0, 0, src.width, src.height);
  const od = out.getContext('2d').createImageData(w, h);
  const S = sd.data, O = od.data, SW = src.width, SH = src.height;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const z = H[6] * x + H[7] * y + H[8];
      const sx = (H[0] * x + H[1] * y + H[2]) / z;
      const sy = (H[3] * x + H[4] * y + H[5]) / z;
      const x0 = Math.max(0, Math.min(SW - 2, Math.floor(sx))), y0 = Math.max(0, Math.min(SH - 2, Math.floor(sy)));
      const fx = Math.min(1, Math.max(0, sx - x0)), fy = Math.min(1, Math.max(0, sy - y0));
      const i00 = (y0 * SW + x0) * 4, i10 = i00 + 4, i01 = i00 + SW * 4, i11 = i01 + 4;
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        O[o + c] = (S[i00 + c] * (1 - fx) + S[i10 + c] * fx) * (1 - fy) + (S[i01 + c] * (1 - fx) + S[i11 + c] * fx) * fy;
      }
      O[o + 3] = 255;
    }
  }
  out.getContext('2d').putImageData(od, 0, 0);
  return out;
}

// ---------- tratamento ----------
// Reflexo: a luz refletida soma "branco" à cor real (I = R + a·255).
// Estima onde a capa ficou mais clara do que a vizinhança (manchas, não letras finas),
// desconta essa luz e reconstrói (inpainting) só o miolo estourado.
export function reduzirReflexo(cv, canvas, forca = 0.5) {
  if (!cv) return canvas;
  const lixo = [];
  const M = () => { const m = new cv.Mat(); lixo.push(m); return m; };
  try {
    const W = canvas.width, H = canvas.height;
    const src = cv.imread(canvas); lixo.push(src);
    const rgb = M();
    cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB);
    // trabalha numa cópia pequena para estimar o reflexo
    const k = 400 / Math.max(W, H);
    const w = Math.round(W * k), h = Math.round(H * k);
    const peq = M();
    cv.resize(rgb, peq, new cv.Size(w, h), 0, 0, cv.INTER_AREA);
    // canal mínimo (o reflexo branco levanta os três canais)
    const can = new cv.MatVector(); lixo.push(can);
    cv.split(peq, can);
    const mn = M(), c0 = can.get(0), c1 = can.get(1), c2 = can.get(2);
    lixo.push(c0, c1, c2);
    cv.min(c0, c1, mn);
    cv.min(mn, c2, mn);
    // fundo sem manchas: abertura morfológica grande
    const tamFundo = Math.round(Math.max(w, h) * 0.3) | 1;
    const kF = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(tamFundo, tamFundo)); lixo.push(kF);
    const fundo = M();
    cv.morphologyEx(mn, fundo, cv.MORPH_OPEN, kF);
    cv.GaussianBlur(fundo, fundo, new cv.Size(0, 0), tamFundo / 4);
    const exc = M();
    cv.subtract(mn, fundo, exc);
    // remove traços finos (letras brancas) para não confundir com reflexo
    const tamTraco = Math.round(Math.max(w, h) * 0.035) | 1;
    const kT = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(tamTraco, tamTraco)); lixo.push(kT);
    cv.morphologyEx(exc, exc, cv.MORPH_OPEN, kT);
    cv.GaussianBlur(exc, exc, new cv.Size(0, 0), tamTraco / 2);
    // alfa = excesso / (255 - fundo), em escala reduzida
    const alfaP = new cv.Mat(h, w, cv.CV_32FC1); lixo.push(alfaP);
    const ganho = 0.5 + forca * 0.6; // 0.5..1.1
    for (let i = 0; i < w * h; i++) {
      const f = fundo.data[i];
      alfaP.data32F[i] = Math.min(0.92, Math.max(0, (exc.data[i] / Math.max(20, 255 - f)) * ganho - 0.04));
    }
    const alfa = M();
    cv.resize(alfaP, alfa, new cv.Size(W, H), 0, 0, cv.INTER_LINEAR);
    const A = alfa.data32F, P = rgb.data;
    const miolo = new cv.Mat(H, W, cv.CV_8UC1, new cv.Scalar(0)); lixo.push(miolo);
    let nMiolo = 0;
    for (let i = 0, j = 0; j < W * H; i += 3, j++) {
      const a = A[j];
      if (a <= 0.01) continue;
      // onde a cor estourou (quase branco), não há o que recuperar: marca para reconstruir
      if (a > 0.45 && Math.min(P[i], P[i + 1], P[i + 2]) > 228 - forca * 20) { miolo.data[j] = 255; nMiolo++; }
      const inv = 1 / (1 - a);
      for (let c = 0; c < 3; c++) P[i + c] = Math.max(0, Math.min(255, (P[i + c] - a * 255) * inv));
    }
    const out = novoCanvas(W, H);
    if (nMiolo > 0 && nMiolo < W * H * 0.25) {
      const kd = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(9, 9)); lixo.push(kd);
      cv.dilate(miolo, miolo, kd);
      const res = M();
      cv.inpaint(rgb, miolo, res, 7, cv.INPAINT_TELEA);
      cv.imshow(out, res);
    } else {
      cv.imshow(out, rgb);
    }
    return out;
  } catch (e) {
    console.warn('reflexo falhou', e);
    return canvas;
  } finally {
    lixo.forEach((x) => { try { x.delete(); } catch {} });
  }
}

// Realce: contraste local (CLAHE) na luminosidade + balanço de branco leve
export function realcar(cv, canvas) {
  const out = novoCanvas(canvas.width, canvas.height);
  const g = out.getContext('2d', { willReadFrequently: true });
  g.drawImage(canvas, 0, 0);
  if (cv) {
    const src = cv.imread(out), rgb = new cv.Mat(), lab = new cv.Mat();
    cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB);
    cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
    const canais = new cv.MatVector();
    cv.split(lab, canais);
    const L = canais.get(0);
    const clahe = new cv.CLAHE(1.2, new cv.Size(8, 8));
    clahe.apply(L, L);
    canais.set(0, L);
    cv.merge(canais, lab);
    cv.cvtColor(lab, rgb, cv.COLOR_Lab2RGB);
    cv.imshow(out, rgb);
    [src, rgb, lab, L, canais].forEach((x) => x.delete());
    clahe.delete();
  }
  // níveis automáticos por canal (corta 0,5% dos extremos), misturado 60%
  const d = g.getImageData(0, 0, out.width, out.height);
  const p = d.data;
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  for (let i = 0; i < p.length; i += 4) for (let c = 0; c < 3; c++) hist[c][p[i + c]]++;
  const n = p.length / 4, corte = n * 0.005;
  // mesmo esticamento nos 3 canais, para não mudar o equilíbrio das cores
  let lo = 255, hi = 0;
  for (const h of hist) {
    let l = 0, a = 255, s = 0;
    while (l < 255 && (s += h[l]) < corte) l++;
    s = 0;
    while (a > 0 && (s += h[a]) < corte) a--;
    lo = Math.min(lo, l); hi = Math.max(hi, a);
  }
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    const est = hi > lo + 20 ? ((v - lo) * 255) / (hi - lo) : v;
    lut[v] = v * 0.4 + est * 0.6;
  }
  for (let i = 0; i < p.length; i += 4) for (let c = 0; c < 3; c++) p[i + c] = lut[p[i + c]];
  g.putImageData(d, 0, 0);
  return out;
}

export function ajustarBrilho(canvas, brilho = 0, contraste = 0) {
  if (!brilho && !contraste) return canvas;
  const out = novoCanvas(canvas.width, canvas.height);
  const g = out.getContext('2d');
  if ('filter' in CanvasRenderingContext2D.prototype) {
    g.filter = `brightness(${100 + brilho}%) contrast(${100 + contraste}%)`;
    g.drawImage(canvas, 0, 0);
  } else {
    // Safari antigo não tem ctx.filter: faz na mão
    g.drawImage(canvas, 0, 0);
    const d = g.getImageData(0, 0, out.width, out.height), p = d.data;
    const fb = 1 + brilho / 100, fc = 1 + contraste / 100;
    for (let i = 0; i < p.length; i += 4) for (let c = 0; c < 3; c++) p[i + c] = ((p[i + c] * fb - 128) * fc) + 128;
    g.putImageData(d, 0, 0);
  }
  return out;
}

// Gera o arquivo final, pequeno (por volta de 50 a 100 KB)
export async function exportar(canvas, maxLado = 800) {
  const k = Math.min(1, maxLado / Math.max(canvas.width, canvas.height));
  const c = novoCanvas(canvas.width * k, canvas.height * k);
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(canvas, 0, 0, c.width, c.height);
  const blob = (t, q) => new Promise((ok) => c.toBlob(ok, t, q));
  let b = await blob('image/webp', 0.8);
  if (!b || b.type !== 'image/webp') b = await blob('image/jpeg', 0.82);
  return b;
}

// Tenta baixar a capa da internet para guardar uma cópia própria (nem todo site permite)
export async function baixarCapa(url) {
  try {
    const r = await fetch(url, { mode: 'cors', referrerPolicy: 'no-referrer' });
    if (!r.ok) return null;
    const b = await r.blob();
    if (!b.type.startsWith('image/')) return null;
    const c = await arquivoParaCanvas(b, 1000);
    if (c.width < 60) return null;
    return exportar(c);
  } catch {
    return null;
  }
}

// ---------- editor (tela cheia) ----------
export function abrirEditor(file) {
  return new Promise(async (resolver) => {
    const el = document.createElement('div');
    el.className = 'editor';
    el.innerHTML = `
      <header><button data-a="cancelar" class="btn-link">Cancelar</button><b data-titulo>Ajuste os cantos</b><span></span></header>
      <div class="editor-area"><div class="editor-palco"><canvas data-img></canvas><svg data-svg></svg><canvas data-lupa class="lupa" width="120" height="120"></canvas></div></div>
      <div class="editor-status" data-status>Carregando ferramentas de imagem...</div>
      <footer data-passo1>
        <button data-a="girar">↻ Girar</button>
        <button data-a="inteira">Foto inteira</button>
        <button data-a="detectar">Detectar</button>
        <button data-a="proximo" class="btn-prim">Próximo</button>
      </footer>
      <footer data-passo2 hidden>
        <div class="editor-ajustes">
          <label><input type="checkbox" data-reflexo checked> Reduzir reflexo</label>
          <label>Força <input type="range" min="0" max="1" step="0.1" value="0.7" data-forca></label>
          <label><input type="checkbox" data-realce checked> Realçar cores e contraste</label>
          <label>Brilho <input type="range" min="-40" max="40" step="2" value="0" data-brilho></label>
          <label>Contraste <input type="range" min="-30" max="40" step="2" value="0" data-contraste></label>
        </div>
        <div class="editor-botoes">
          <button data-a="voltar">Voltar</button>
          <button data-a="comparar">Ver original</button>
          <button data-a="salvar" class="btn-prim">Usar esta capa</button>
        </div>
      </footer>`;
    document.body.appendChild(el);
    document.body.classList.add('sem-rolagem');
    const $ = (s) => el.querySelector(s);
    const cImg = $('[data-img]'), svg = $('[data-svg]'), lupa = $('[data-lupa]'), status = $('[data-status]');
    let foto = await arquivoParaCanvas(file);
    let cantos = cantosPadrao(foto);
    let cv = null, endireitada = null, resultado = null, arrastando = -1;

    const fechar = (v) => {
      el.remove();
      document.body.classList.remove('sem-rolagem');
      resolver(v);
    };

    function desenhar() {
      cImg.width = foto.width;
      cImg.height = foto.height;
      cImg.getContext('2d').drawImage(foto, 0, 0);
      svg.setAttribute('viewBox', `0 0 ${foto.width} ${foto.height}`);
      const r = Math.max(foto.width, foto.height) * 0.025;
      svg.innerHTML =
        `<polygon points="${cantos.map((p) => `${p.x},${p.y}`).join(' ')}" class="poli"/>` +
        cantos.map((p, i) => `<circle cx="${p.x}" cy="${p.y}" r="${r}" data-i="${i}" class="canto"/>`).join('');
    }

    function pontoDoEvento(e) {
      const b = svg.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(foto.width, ((e.clientX - b.left) / b.width) * foto.width)),
        y: Math.max(0, Math.min(foto.height, ((e.clientY - b.top) / b.height) * foto.height)),
        sx: e.clientX - b.left, sy: e.clientY - b.top,
      };
    }
    function mostrarLupa(p) {
      const g = lupa.getContext('2d'), z = 60 * (foto.width / svg.getBoundingClientRect().width) / 2.5;
      g.clearRect(0, 0, 120, 120);
      g.drawImage(foto, p.x - z, p.y - z, z * 2, z * 2, 0, 0, 120, 120);
      g.strokeStyle = '#e33'; g.beginPath(); g.moveTo(60, 50); g.lineTo(60, 70); g.moveTo(50, 60); g.lineTo(70, 60); g.stroke();
      lupa.style.display = 'block';
      lupa.style.left = (p.sx < 150 ? p.sx + 30 : p.sx - 150) + 'px';
      lupa.style.top = Math.max(0, p.sy - 150) + 'px';
    }
    svg.addEventListener('pointerdown', (e) => {
      const p = pontoDoEvento(e);
      // pega o canto mais próximo, mesmo se o dedo não acertar o círculo em cheio
      let melhor = -1, md = Infinity;
      cantos.forEach((c, i) => { const d = dist(c, p); if (d < md) { md = d; melhor = i; } });
      if (md > Math.max(foto.width, foto.height) * 0.15) return;
      arrastando = melhor;
      svg.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    svg.addEventListener('pointermove', (e) => {
      if (arrastando < 0) return;
      const p = pontoDoEvento(e);
      cantos[arrastando] = { x: p.x, y: p.y };
      desenhar();
      mostrarLupa(p);
    });
    const soltar = () => { arrastando = -1; lupa.style.display = 'none'; };
    svg.addEventListener('pointerup', soltar);
    svg.addEventListener('pointercancel', soltar);

    function processar() {
      let c = endireitada;
      if ($('[data-reflexo]').checked) c = reduzirReflexo(cv, c, +$('[data-forca]').value);
      if ($('[data-realce]').checked) c = realcar(cv, c);
      c = ajustarBrilho(c, +$('[data-brilho]').value, +$('[data-contraste]').value);
      resultado = c;
      mostrar(c);
    }
    function mostrar(c) {
      cImg.width = c.width; cImg.height = c.height;
      cImg.getContext('2d').drawImage(c, 0, 0);
    }
    let timer;
    el.querySelectorAll('[data-passo2] input').forEach((i) =>
      i.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(processar, 120); }));

    el.addEventListener('click', async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (!a) return;
      if (a === 'cancelar') fechar(null);
      if (a === 'girar') { foto = girar90(foto); cantos = detectarCantos(cv, foto) || cantosPadrao(foto); desenhar(); }
      if (a === 'inteira') { cantos = [{ x: 0, y: 0 }, { x: foto.width, y: 0 }, { x: foto.width, y: foto.height }, { x: 0, y: foto.height }]; desenhar(); }
      if (a === 'detectar') { const d = detectarCantos(cv, foto); if (d) { cantos = d; desenhar(); } else status.textContent = 'Não achei as bordas sozinho. Arraste os 4 cantos.'; }
      if (a === 'proximo') {
        status.textContent = 'Processando...';
        await new Promise((r) => setTimeout(r, 20));
        endireitada = endireitar(cv, foto, cantos);
        svg.style.display = 'none';
        $('[data-passo1]').hidden = true; $('[data-passo2]').hidden = false;
        $('[data-titulo]').textContent = 'Tratamento';
        processar();
        status.textContent = cv ? '' : 'Ferramentas avançadas indisponíveis: só ajuste básico.';
      }
      if (a === 'voltar') {
        svg.style.display = ''; $('[data-passo1]').hidden = false; $('[data-passo2]').hidden = true;
        $('[data-titulo]').textContent = 'Ajuste os cantos'; desenhar();
      }
      if (a === 'comparar') {
        const b = e.target.closest('button');
        if (b.dataset.on) { delete b.dataset.on; b.textContent = 'Ver original'; mostrar(resultado); }
        else { b.dataset.on = 1; b.textContent = 'Ver tratada'; mostrar(endireitada); }
      }
      if (a === 'salvar') fechar(await exportar(resultado || endireitada));
    });

    desenhar();
    cv = (await carregarOpenCV())?.cv || null;
    if (!el.isConnected) return;
    if (cv) {
      const d = detectarCantos(cv, foto);
      if (d) cantos = d;
      status.textContent = d ? 'Bordas detectadas. Ajuste os cantos se precisar.' : 'Arraste os 4 cantos até as bordas do livro.';
      desenhar();
    } else {
      status.textContent = 'Arraste os 4 cantos até as bordas do livro.';
    }
  });
}
