// Busca de dados do livro na internet: BrasilAPI, Google Books e Open Library
import { CONFIG } from './config.js';
import { para10, para13 } from './isbn.js';

async function getJSON(url, ms = 8000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

const https = (u) => (u ? u.replace(/^http:/, 'https:') : u);
const lista = (a) => (Array.isArray(a) ? a.filter(Boolean).join('; ') : a || '');
const anoDe = (s) => {
  const m = String(s || '').match(/\d{4}/);
  return m ? +m[0] : null;
};

function googleKey() {
  return CONFIG.GOOGLE_BOOKS_API_KEY ? `&key=${CONFIG.GOOGLE_BOOKS_API_KEY}` : '';
}

function capaGoogle(info) {
  const l = info.imageLinks || {};
  const u = l.extraLarge || l.large || l.medium || l.thumbnail || l.smallThumbnail;
  return u ? https(u).replace('&edge=curl', '') : null;
}

function deGoogle(item) {
  const v = item.volumeInfo || {};
  const ids = v.industryIdentifiers || [];
  const i13 = ids.find((x) => x.type === 'ISBN_13')?.identifier;
  const i10 = ids.find((x) => x.type === 'ISBN_10')?.identifier;
  return {
    fonte: 'google',
    isbn13: i13 || para13(i10 || '') || null,
    titulo: v.title,
    subtitulo: v.subtitle,
    autores: lista(v.authors),
    editora: v.publisher,
    ano: anoDe(v.publishedDate),
    paginas: v.pageCount || null,
    idioma: v.language,
    assuntos: lista(v.categories),
    sinopse: v.description,
    capas: [capaGoogle(v)].filter(Boolean),
  };
}

async function brasilApi(isbn) {
  const d = await getJSON(`https://brasilapi.com.br/api/isbn/v1/${isbn}`);
  if (!d || !d.title) return null;
  return {
    fonte: 'brasilapi',
    titulo: d.title,
    subtitulo: d.subtitle,
    autores: lista(d.authors),
    editora: d.publisher,
    ano: d.year || null,
    paginas: d.page_count || null,
    assuntos: lista(d.subjects),
    sinopse: d.synopsis,
    edicao: d.edition || null,
    capas: [https(d.cover_url)].filter(Boolean),
  };
}

async function googleIsbn(isbn) {
  const d = await getJSON(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}${googleKey()}`);
  const item = d?.items?.[0];
  if (!item) return null;
  const r = deGoogle(item);
  // O resumo da busca às vezes vem sem sinopse; o detalhe do volume é mais completo
  const full = await getJSON(`https://www.googleapis.com/books/v1/volumes/${item.id}?${googleKey().slice(1)}`);
  if (full?.volumeInfo) {
    const f = deGoogle(full);
    for (const k of Object.keys(f)) if (!r[k] || (Array.isArray(r[k]) && !r[k].length)) r[k] = f[k];
    if (f.capas[0]) r.capas = [f.capas[0], ...r.capas];
  }
  return r;
}

async function openLibrary(isbn) {
  const d = await getJSON(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`);
  const b = d?.[`ISBN:${isbn}`];
  if (!b) return null;
  return {
    fonte: 'openlibrary',
    titulo: b.title,
    subtitulo: b.subtitle,
    autores: lista((b.authors || []).map((a) => a.name)),
    editora: lista((b.publishers || []).map((p) => p.name)),
    ano: anoDe(b.publish_date),
    paginas: b.number_of_pages || null,
    assuntos: lista((b.subjects || []).slice(0, 8).map((s) => s.name)),
    capas: [https(b.cover?.large || b.cover?.medium)].filter(Boolean),
  };
}

const CAMPOS = ['titulo', 'subtitulo', 'autores', 'editora', 'ano', 'paginas', 'idioma', 'assuntos', 'sinopse', 'edicao'];

// Junta as fontes: para cada campo usa a primeira fonte que tiver o dado
function juntar(fontes) {
  const r = { fontes: [], capas: [] };
  for (const f of fontes) {
    if (!f) continue;
    r.fontes.push(f.fonte);
    for (const c of CAMPOS) if ((r[c] == null || r[c] === '') && f[c]) r[c] = f[c];
    // sinopse mais longa costuma ser a melhor
    if (f.sinopse && r.sinopse && f.sinopse.length > r.sinopse.length * 1.5) r.sinopse = f.sinopse;
    r.capas.push(...(f.capas || []));
  }
  if (r.sinopse) r.sinopse = r.sinopse.replace(/<[^>]+>/g, '').trim();
  for (const c of CAMPOS) if (typeof r[c] === 'string') r[c] = r[c].replace(/[ \t]+/g, ' ').trim();
  return r;
}

export async function buscarPorIsbn(isbnQualquer) {
  const isbn13 = para13(isbnQualquer);
  if (!isbn13) return null;
  const isbn10 = para10(isbn13);
  const [a, b, c] = await Promise.all([brasilApi(isbn13), googleIsbn(isbn13), openLibrary(isbn13)]);
  const r = juntar([a, b, c]);
  r.isbn13 = isbn13;
  r.isbn10 = isbn10;
  r.capas.push(`https://covers.openlibrary.org/b/isbn/${isbn13}-L.jpg?default=false`);
  // Amazon tem capa de muitos livros brasileiros, mas só acha pelo ISBN-10 (livros com prefixo 978)
  if (isbn10) r.capas.push(`https://m.media-amazon.com/images/P/${isbn10}.01._SCLZZZZZZZ_.jpg`);
  r.capas = [...new Set(r.capas)];
  r.encontrado = r.fontes.length > 0 && !!r.titulo;
  return r;
}

// Capas de outras edições do mesmo título (quando a edição exata não tem capa na internet).
// Podem ser diferentes do seu exemplar: nunca são escolhidas automaticamente.
export async function capasDeOutrasEdicoes(titulo, autores, editora) {
  if (!titulo) return [];
  const autor = (autores || '').split(';')[0].trim().split(/\s+/).pop() || '';
  const q = encodeURIComponent(`intitle:"${titulo.replace(/"/g, '')}"${autor ? ` inauthor:${autor}` : ''}`);
  const d = await getJSON(`https://www.googleapis.com/books/v1/volumes?q=${q}&maxResults=12&printType=books${googleKey()}`);
  const ed = (editora || '').toLowerCase().split(/\s+/)[0];
  return (d?.items || [])
    .map((it) => ({ url: capaGoogle(it.volumeInfo || {}), editora: (it.volumeInfo?.publisher || '').toLowerCase() }))
    .filter((x) => x.url)
    .sort((a, b) => (ed && b.editora.includes(ed)) - (ed && a.editora.includes(ed)))
    .map((x) => x.url)
    .slice(0, 6);
}

// Busca por título/autor, para livros sem código de barras
export async function buscarPorTexto(texto) {
  const q = encodeURIComponent(texto.trim());
  const [g, o] = await Promise.all([
    getJSON(`https://www.googleapis.com/books/v1/volumes?q=${q}&maxResults=20&printType=books${googleKey()}`),
    getJSON(`https://openlibrary.org/search.json?q=${q}&limit=15&fields=title,subtitle,author_name,publisher,first_publish_year,isbn,cover_i,number_of_pages_median,language`),
  ]);
  const res = [];
  for (const it of g?.items || []) res.push(deGoogle(it));
  for (const d of o?.docs || []) {
    const isbns = (d.isbn || []).map((x) => para13(x)).filter(Boolean);
    res.push({
      fonte: 'openlibrary',
      isbn13: isbns.find((x) => x.startsWith('97885') || x.startsWith('97865')) || isbns[0] || null,
      titulo: d.title,
      subtitulo: d.subtitle,
      autores: lista(d.author_name),
      editora: (d.publisher || [])[0],
      ano: d.first_publish_year || null,
      paginas: d.number_of_pages_median || null,
      capas: d.cover_i ? [`https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg`] : [],
    });
  }
  return res.filter((r) => r.titulo);
}

// Confere se a imagem da capa existe de verdade (algumas fontes devolvem imagem vazia)
export function testarImagem(url) {
  return new Promise((ok) => {
    const img = new Image();
    const t = setTimeout(() => ok(null), 8000);
    img.onload = () => {
      clearTimeout(t);
      ok(img.naturalWidth > 40 && img.naturalHeight > 40 ? { url, w: img.naturalWidth, h: img.naturalHeight } : null);
    };
    img.onerror = () => {
      clearTimeout(t);
      ok(null);
    };
    img.referrerPolicy = 'no-referrer';
    img.src = url;
  });
}

export async function capasValidas(urls) {
  const r = (await Promise.all(urls.map(testarImagem))).filter(Boolean);
  return r.sort((a, b) => b.w * b.h - a.w * a.h);
}
