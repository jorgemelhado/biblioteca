// Acesso ao Supabase + cópia local (IndexedDB) para busca instantânea e uso offline
import { CONFIG } from './config.js';

export const configurado = !CONFIG.SUPABASE_URL.includes('SEU-PROJETO');
export const sb = configurado
  ? window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true },
    })
  : null;

// ---------- IndexedDB mínimo ----------
let _idb;
function idb() {
  if (_idb) return _idb;
  _idb = new Promise((ok, err) => {
    const r = indexedDB.open('biblioteca', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('livros', { keyPath: 'id' });
      r.result.createObjectStore('meta');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => err(r.error);
  });
  return _idb;
}
async function tx(store, mode, fn) {
  const db = await idb();
  return new Promise((ok, err) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const res = fn(s);
    // quando a chave não existe, o resultado é undefined: não devolver o próprio IDBRequest
    t.oncomplete = () => ok(res instanceof IDBRequest ? res.result : res);
    t.onerror = () => err(t.error);
  });
}
const metaGet = (k) => tx('meta', 'readonly', (s) => s.get(k));
const metaSet = (k, v) => tx('meta', 'readwrite', (s) => s.put(v, k));
const locaisTodos = () => tx('livros', 'readonly', (s) => s.getAll());
const localPut = (livros) => tx('livros', 'readwrite', (s) => livros.forEach((l) => s.put(l)));
const localDel = (ids) => tx('livros', 'readwrite', (s) => ids.forEach((id) => s.delete(id)));
const localLimpar = () =>
  Promise.all([tx('livros', 'readwrite', (s) => s.clear()), tx('meta', 'readwrite', (s) => s.clear())]);

// ---------- Estado em memória ----------
export const estado = { livros: new Map(), usuario: null };

export async function carregarLocal() {
  const todos = await locaisTodos();
  estado.livros = new Map(todos.map((l) => [l.id, l]));
  return todos.length;
}

// Sincroniza só o que mudou desde a última vez
// completo = true baixa tudo de novo (útil se a cópia local ficou desatualizada)
export async function sincronizar(completo = false) {
  if (!sb || !navigator.onLine) return false;
  if (completo) await localLimpar().then(() => estado.livros.clear());
  const desde = (await metaGet('cursor')) || '1970-01-01T00:00:00Z';
  let maior = desde;
  const passo = 1000;
  for (let ini = 0; ; ini += passo) {
    const { data, error } = await sb
      .from('livros')
      .select('*')
      .gt('atualizado_em', desde)
      .order('atualizado_em', { ascending: true })
      .range(ini, ini + passo - 1);
    if (error) throw error;
    if (data.length) {
      await localPut(data);
      data.forEach((l) => estado.livros.set(l.id, l));
      maior = data[data.length - 1].atualizado_em;
    }
    if (data.length < passo) break;
  }
  const desdeExc = (await metaGet('cursorExc')) || '1970-01-01T00:00:00Z';
  const { data: exc, error: e2 } = await sb
    .from('livros_excluidos')
    .select('id, excluido_em')
    .gt('excluido_em', desdeExc)
    .order('excluido_em');
  if (e2) throw e2;
  if (exc?.length) {
    await localDel(exc.map((x) => x.id));
    exc.forEach((x) => estado.livros.delete(x.id));
    await metaSet('cursorExc', exc[exc.length - 1].excluido_em);
  }
  await metaSet('cursor', maior);
  return true;
}

// ---------- Login ----------
export async function sessaoAtual() {
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  estado.usuario = data.session?.user || null;
  return estado.usuario;
}
export async function entrar(email, senha) {
  const { data, error } = await sb.auth.signInWithPassword({ email, password: senha });
  if (error) throw error;
  estado.usuario = data.user;
  return data.user;
}
export async function criarConta(email, senha) {
  const { data, error } = await sb.auth.signUp({ email, password: senha });
  if (error) throw error;
  return data;
}
export async function sair() {
  await sb.auth.signOut();
  await localLimpar();
  estado.livros.clear();
  estado.usuario = null;
}

// ---------- Livros ----------
const COLUNAS = [
  'isbn13', 'isbn10', 'titulo', 'subtitulo', 'autores', 'tradutor', 'editora', 'ano', 'edicao', 'paginas',
  'idioma', 'assuntos', 'colecao', 'sinopse', 'localizacao', 'situacao', 'emprestado_para', 'avaliacao',
  'notas', 'capa_url', 'capa_path', 'fonte', 'incompleto', 'exemplares',
];
function limparRegistro(l) {
  const r = {};
  for (const c of COLUNAS) {
    if (!(c in l)) continue;
    let v = l[c];
    if (typeof v === 'string') v = v.trim() || null;
    if (['ano', 'paginas', 'avaliacao', 'exemplares'].includes(c)) v = v == null || v === '' ? null : parseInt(v, 10) || null;
    r[c] = v;
  }
  return r;
}

export async function salvarLivro(livro) {
  const reg = limparRegistro(livro);
  const q = livro.id
    ? sb.from('livros').update(reg).eq('id', livro.id).select().single()
    : sb.from('livros').insert(reg).select().single();
  const { data, error } = await q;
  if (error) {
    if (/exemplares/.test(error.message)) throw new Error('Falta atualizar o banco: rode no Supabase o comando "alter table public.livros add column if not exists exemplares int not null default 1;"');
    throw error;
  }
  estado.livros.set(data.id, data);
  await localPut([data]);
  return data;
}

export async function excluirLivro(livro) {
  if (livro.capa_path) await sb.storage.from('capas').remove([livro.capa_path]);
  const { error } = await sb.from('livros').delete().eq('id', livro.id);
  if (error) throw error;
  estado.livros.delete(livro.id);
  await localDel([livro.id]);
}

export async function somarExemplar(livro, n = 1) {
  return salvarLivro({ id: livro.id, exemplares: Math.max(1, (livro.exemplares || 1) + n) });
}

export function acharPorIsbn(isbn13) {
  for (const l of estado.livros.values()) if (l.isbn13 === isbn13) return l;
  return null;
}

// ---------- Capas ----------
export function urlCapa(l) {
  if (l?.capa_path) return sb.storage.from('capas').getPublicUrl(l.capa_path).data.publicUrl;
  return l?.capa_url || null;
}

export async function enviarCapa(blob, antigoPath) {
  const uid = estado.usuario.id;
  const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
  const path = `${uid}/${crypto.randomUUID()}.${ext}`;
  const { error } = await sb.storage.from('capas').upload(path, blob, { contentType: blob.type, upsert: false });
  if (error) throw error;
  if (antigoPath) sb.storage.from('capas').remove([antigoPath]);
  return path;
}

export async function removerCapaArquivo(path) {
  if (path) await sb.storage.from('capas').remove([path]);
}
