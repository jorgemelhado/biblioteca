import * as db from './db.js';
import { estado } from './db.js';
import { buscarPorIsbn, buscarPorTexto, capasValidas, capasDeOutrasEdicoes } from './lookup.js';
import { Leitor } from './scanner.js';
import { abrirEditor, baixarCapa, carregarOpenCV } from './photo.js';
import { para13, para10, formatar, limpar } from './isbn.js';

const app = document.getElementById('app');
const SITUACOES = {
  nao_lido: 'Não lido', lendo: 'Lendo', lido: 'Lido', emprestado: 'Emprestado', desejado: 'Lista de desejos',
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const pref = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem('pref.' + k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem('pref.' + k, JSON.stringify(v)),
};

// ---------- avisos ----------
function aviso(msg, tipo = '', acao) {
  const t = document.createElement('div');
  t.className = 'toast ' + tipo;
  t.innerHTML = `<span>${esc(msg)}</span>`;
  if (acao) {
    const b = document.createElement('button');
    b.textContent = acao.texto;
    b.onclick = () => { acao.fn(); t.remove(); };
    t.appendChild(b);
  }
  document.getElementById('toasts').appendChild(t);
  setTimeout(() => t.remove(), acao ? 6000 : 3200);
}
function erro(e) {
  console.error(e);
  aviso(e?.message || String(e), 'erro');
}

// ---------- navegação ----------
let limparTela = null;
const rotas = [
  [/^#?\/?$/, telaLista],
  [/^#\/livro\/(.+)$/, telaLivro],
  [/^#\/editar\/(.+)$/, (id) => telaForm({ ...estado.livros.get(id) })],
  [/^#\/novo$/, telaNovo],
  [/^#\/mais$/, telaMais],
  [/^#\/resumo$/, telaResumo],
];
async function navegar() {
  if (limparTela) { limparTela(); limparTela = null; }
  if (!db.configurado) return telaSemConfig();
  if (!estado.usuario) return telaLogin();
  const h = location.hash || '#/';
  for (const [re, fn] of rotas) {
    const m = h.match(re);
    if (m) { window.scrollTo(0, 0); return fn(...m.slice(1)); }
  }
  location.hash = '#/';
}
window.addEventListener('hashchange', navegar);
const ir = (h) => (location.hash = h);

function barra(titulo, voltar = true, extra = '') {
  return `<header class="barra">
    ${voltar ? `<button class="btn-icone" onclick="history.length > 1 ? history.back() : (location.hash = '#/')" aria-label="Voltar">‹</button>` : '<img class="logo" src="icons/icone-192.png" alt="">'}
    <h1>${esc(titulo)}</h1>${extra}</header>`;
}

// ---------- telas: configuração e login ----------
function telaSemConfig() {
  app.innerHTML = `${barra('Biblioteca', false)}<main class="pad"><div class="cartao">
    <h2>Falta configurar o Supabase</h2>
    <p>Edite o arquivo <code>js/config.js</code> com a URL e a chave <i>anon</i> do seu projeto Supabase.
    O passo a passo está no <code>README.md</code> do repositório.</p></div></main>`;
}

function telaLogin() {
  app.innerHTML = `${barra('Biblioteca', false)}<main class="pad"><form class="cartao login" id="f">
    <h2>Entrar</h2>
    <label>E-mail<input name="email" type="email" autocomplete="username" required></label>
    <label>Senha<input name="senha" type="password" autocomplete="current-password" required minlength="6"></label>
    <button class="btn-prim" type="submit">Entrar</button>
    <button class="btn-link" type="button" id="criar">Primeiro acesso? Criar conta</button>
  </form></main>`;
  const f = document.getElementById('f');
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await db.entrar(f.email.value, f.senha.value);
      await iniciarDados();
      navegar();
    } catch (err) { erro(traduzErro(err)); }
  };
  document.getElementById('criar').onclick = async () => {
    if (!f.reportValidity()) return;
    try {
      const r = await db.criarConta(f.email.value, f.senha.value);
      if (r.session) { estado.usuario = r.user; await iniciarDados(); navegar(); }
      else aviso('Conta criada. Confirme pelo link enviado ao seu e-mail e depois entre.');
    } catch (err) { erro(traduzErro(err)); }
  };
}
function traduzErro(e) {
  const m = e?.message || '';
  if (/Invalid login/i.test(m)) return new Error('E-mail ou senha incorretos.');
  if (/Email not confirmed/i.test(m)) return new Error('Confirme o e-mail pelo link que o Supabase enviou.');
  if (/Signups not allowed/i.test(m)) return new Error('Criação de contas desativada neste sistema.');
  return e;
}

// ---------- busca ----------
const ALIAS = {
  titulo: ['titulo', 'subtitulo'], autor: ['autores'], autores: ['autores'], editora: ['editora'],
  isbn: ['isbn13', 'isbn10'], ano: ['ano'], assunto: ['assuntos'], assuntos: ['assuntos'], local: ['localizacao'],
  localizacao: ['localizacao'], nota: ['notas'], notas: ['notas'], situacao: ['situacao_txt'], colecao: ['colecao'],
  tradutor: ['tradutor'], idioma: ['idioma'], emprestado: ['emprestado_para'],
};
const TODOS = ['titulo', 'subtitulo', 'autores', 'tradutor', 'editora', 'ano', 'edicao', 'idioma', 'assuntos', 'colecao',
  'sinopse', 'localizacao', 'emprestado_para', 'notas', 'isbn13', 'isbn10', 'situacao_txt'];
const cacheIdx = new WeakMap();
function indice(l) {
  let i = cacheIdx.get(l);
  if (i) return i;
  i = {};
  const x = { ...l, situacao_txt: SITUACOES[l.situacao] };
  for (const c of TODOS) i[c] = norm(x[c]);
  i.tudo = TODOS.map((c) => i[c]).join(' | ');
  cacheIdx.set(l, i);
  return i;
}
function filtrar(livros, q) {
  const termos = [];
  const re = /(\w+):("[^"]*"|\S+)|"([^"]+)"|(\S+)/g;
  let m;
  const nq = norm(q);
  while ((m = re.exec(nq))) {
    if (m[1] && ALIAS[m[1]]) termos.push({ campos: ALIAS[m[1]], v: m[2].replace(/"/g, '') });
    else termos.push({ campos: null, v: (m[3] || m[4] || m[0]).replace(/"/g, '') });
  }
  if (!termos.length) return livros;
  return livros.filter((l) => {
    const i = indice(l);
    return termos.every((t) => {
      const v = t.v.replace(/-/g, '');
      if (!t.campos) return i.tudo.includes(t.v) || (v.length >= 9 && /^\d+x?$/.test(v) && (i.isbn13.includes(v) || i.isbn10.includes(v)));
      return t.campos.some((c) => i[c].includes(t.campos[0] === 'isbn13' ? v : t.v));
    });
  });
}
const sobrenome = (a) => norm((a || '').split(';')[0].trim().split(/\s+/).pop());
const ORDENS = {
  titulo: (a, b) => norm(a.titulo).localeCompare(norm(b.titulo), 'pt'),
  autor: (a, b) => sobrenome(a.autores).localeCompare(sobrenome(b.autores), 'pt') || ORDENS.titulo(a, b),
  recentes: (a, b) => (b.criado_em || '').localeCompare(a.criado_em || ''),
  ano: (a, b) => (b.ano || 0) - (a.ano || 0),
  local: (a, b) => norm(a.localizacao).localeCompare(norm(b.localizacao), 'pt', { numeric: true }) || ORDENS.titulo(a, b),
};

function capaHtml(l, cls = 'capa') {
  const u = db.urlCapa(l);
  if (u) return `<img class="${cls}" src="${esc(u)}" loading="lazy" referrerpolicy="no-referrer" alt="">`;
  const cor = [...(l.titulo || '?')].reduce((s, c) => s + c.charCodeAt(0), 0) % 360;
  return `<div class="${cls} sem-capa" style="--h:${cor}"><span>${esc(l.titulo)}</span></div>`;
}

// ---------- tela: lista ----------
function telaLista() {
  const ui = { q: pref.get('q', ''), ordem: pref.get('ordem', 'titulo'), vista: pref.get('vista', 'grade'), sit: pref.get('sit', '') };
  app.innerHTML = `${barra('Biblioteca', false, `<button class="btn-icone" onclick="location.hash='#/resumo'" aria-label="Resumo e gráficos" title="Resumo e gráficos">📊</button><button class="btn-icone" onclick="location.hash='#/mais'" aria-label="Mais">⋯</button>`)}
  <div class="busca-fixa">
    <input id="q" type="search" placeholder="Buscar em tudo (ex.: machado, autor:rosa, local:estante 2)" value="${esc(ui.q)}" autocomplete="off">
    <div class="filtros">
      <select id="sit"><option value="">Todos</option>${Object.entries(SITUACOES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}<option value="_inc">Incompletos</option><option value="_semcapa">Sem capa</option></select>
      <select id="ordem"><option value="titulo">Título</option><option value="autor">Autor (sobrenome)</option><option value="recentes">Recentes</option><option value="ano">Ano</option><option value="local">Localização</option></select>
      <button id="vista" class="btn-icone" aria-label="Mudar visualização">${ui.vista === 'grade' ? '☰' : '▦'}</button>
      <span id="conta" class="conta"></span>
    </div>
  </div>
  <main id="lista" class="${ui.vista}"></main>
  <button class="fab" onclick="location.hash='#/novo'">＋ Cadastrar</button>`;
  const $q = document.getElementById('q'), $l = document.getElementById('lista');
  document.getElementById('sit').value = ui.sit;
  document.getElementById('ordem').value = ui.ordem;
  let res = [], mostrados = 0;
  const LOTE = 120;
  function mais() {
    const fatia = res.slice(mostrados, mostrados + LOTE);
    mostrados += fatia.length;
    const html = fatia.map((l) => ui.vista === 'grade'
      ? `<a class="item-grade" href="#/livro/${l.id}">${capaHtml(l)}<b>${esc(l.titulo)}${(l.exemplares || 1) > 1 ? ` <span class="tag">×${l.exemplares}</span>` : ''}</b><small>${esc((l.autores || '').split(';')[0])}</small></a>`
      : `<a class="item-linha" href="#/livro/${l.id}">${capaHtml(l, 'capa mini')}<div><b>${esc(l.titulo)}${(l.exemplares || 1) > 1 ? ` <span class="tag">×${l.exemplares}</span>` : ''}</b>${l.subtitulo ? `<small>${esc(l.subtitulo)}</small>` : ''}<small>${esc(l.autores || '')}</small><small class="cinza">${esc([l.editora, l.ano, l.localizacao].filter(Boolean).join(' · '))}</small></div>${l.situacao !== 'nao_lido' ? `<span class="tag ${l.situacao}">${SITUACOES[l.situacao]}</span>` : ''}</a>`).join('');
    document.getElementById('sentinela')?.remove();
    $l.insertAdjacentHTML('beforeend', html + (mostrados < res.length ? '<div id="sentinela"></div>' : ''));
    const s = document.getElementById('sentinela');
    if (s) obs.observe(s);
  }
  const obs = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && mais(), { rootMargin: '600px' });
  function render() {
    let todos = [...estado.livros.values()];
    if (ui.sit === '_inc') todos = todos.filter((l) => l.incompleto);
    else if (ui.sit === '_semcapa') todos = todos.filter((l) => !l.capa_path && !l.capa_url);
    else if (ui.sit) todos = todos.filter((l) => l.situacao === ui.sit);
    res = filtrar(todos, ui.q).sort(ORDENS[ui.ordem]);
    document.getElementById('conta').textContent = `${res.length} de ${estado.livros.size}`;
    $l.className = ui.vista;
    $l.innerHTML = res.length ? '' : `<p class="vazio">${estado.livros.size ? 'Nenhum livro encontrado.' : 'Nenhum livro ainda. Toque em “Cadastrar” para começar.'}</p>`;
    mostrados = 0;
    mais();
  }
  let t;
  $q.oninput = () => { clearTimeout(t); t = setTimeout(() => { ui.q = $q.value; pref.set('q', ui.q); render(); }, 120); };
  document.getElementById('sit').onchange = (e) => { ui.sit = e.target.value; pref.set('sit', ui.sit); render(); };
  document.getElementById('ordem').onchange = (e) => { ui.ordem = e.target.value; pref.set('ordem', ui.ordem); render(); };
  document.getElementById('vista').onclick = (e) => {
    ui.vista = ui.vista === 'grade' ? 'linhas' : 'grade';
    pref.set('vista', ui.vista);
    e.target.textContent = ui.vista === 'grade' ? '☰' : '▦';
    render();
  };
  render();
  const aoSync = () => render();
  window.addEventListener('dados-atualizados', aoSync);
  limparTela = () => { obs.disconnect(); window.removeEventListener('dados-atualizados', aoSync); };
}

// ---------- tela: detalhes ----------
function telaLivro(id) {
  const l = estado.livros.get(id);
  if (!l) { app.innerHTML = `${barra('Livro')}<main class="pad"><p>Livro não encontrado.</p></main>`; return; }
  const linha = (rot, v, busca) => v ? `<dt>${rot}</dt><dd>${busca ? v.split(';').map((x) => `<a href="#/" data-busca="${esc(busca)}:&quot;${esc(x.trim())}&quot;">${esc(x.trim())}</a>`).join('; ') : esc(v)}</dd>` : '';
  app.innerHTML = `${barra('Detalhes', true, `<button class="btn-icone" onclick="location.hash='#/editar/${l.id}'" aria-label="Editar">✎</button>`)}
  <main class="pad detalhe">
    <div class="detalhe-topo">${capaHtml(l, 'capa grande')}
      <div><h2>${esc(l.titulo)}</h2>${l.subtitulo ? `<p class="sub">${esc(l.subtitulo)}</p>` : ''}
      <p>${esc(l.autores || '')}</p><span class="tag ${l.situacao}">${SITUACOES[l.situacao]}${l.situacao === 'emprestado' && l.emprestado_para ? ': ' + esc(l.emprestado_para) : ''}</span>
      ${l.avaliacao ? `<p class="estrelas">${'★'.repeat(l.avaliacao)}${'☆'.repeat(5 - l.avaliacao)}</p>` : ''}
      ${l.incompleto ? '<p class="alerta">Cadastro incompleto</p>' : ''}</div></div>
    <dl>
      ${linha('Localização', l.localizacao)}${(l.exemplares || 1) > 1 ? linha('Exemplares', String(l.exemplares)) : ''}${linha('Autores', l.autores, 'autor')}${linha('Tradução', l.tradutor)}
      ${linha('Editora', l.editora, 'editora')}${linha('Ano', l.ano)}${linha('Edição', l.edicao)}${linha('Páginas', l.paginas)}
      ${linha('Idioma', l.idioma)}${linha('Coleção', l.colecao)}${linha('Assuntos', l.assuntos, 'assunto')}
      ${linha('ISBN-13', formatar(l.isbn13))}${linha('ISBN-10', l.isbn10)}
    </dl>
    ${l.sinopse ? `<h3>Sinopse</h3><p class="sinopse">${esc(l.sinopse)}</p>` : ''}
    ${l.notas ? `<h3>Notas</h3><p class="sinopse">${esc(l.notas)}</p>` : ''}
    <div class="acoes"><button class="btn-prim" onclick="location.hash='#/editar/${l.id}'">Editar</button><button class="btn-perigo" id="del">Excluir</button></div>
  </main>`;
  app.querySelectorAll('[data-busca]').forEach((a) => (a.onclick = () => pref.set('q', a.dataset.busca)));
  document.getElementById('del').onclick = async () => {
    if (!confirm(`Excluir “${l.titulo}”?`)) return;
    try { await db.excluirLivro(l); aviso('Livro excluído.'); ir('#/'); } catch (e) { erro(e); }
  };
}

// ---------- tela: cadastrar ----------
function telaNovo() {
  const aba = pref.get('aba', 'scan');
  app.innerHTML = `${barra('Cadastrar')}
  <nav class="abas">
    <button data-aba="scan">📷 Código de barras</button><button data-aba="isbn">ISBN</button><button data-aba="titulo">Título</button><button data-aba="manual">Manual</button>
  </nav><main id="aba" class="pad"></main>`;
  const $a = document.getElementById('aba');
  let parar = null;
  function abrir(nome) {
    parar?.(); parar = null;
    pref.set('aba', nome);
    app.querySelectorAll('[data-aba]').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === nome));
    if (nome === 'scan') parar = abaScan($a);
    if (nome === 'isbn') abaIsbn($a);
    if (nome === 'titulo') abaTitulo($a);
    if (nome === 'manual') telaForm({}, $a);
  }
  app.querySelectorAll('[data-aba]').forEach((b) => (b.onclick = () => abrir(b.dataset.aba)));
  abrir(aba);
  limparTela = () => parar?.();
}

function abaScan($a) {
  const rapido = pref.get('rapido', false);
  $a.innerHTML = `
    <div class="camera"><video muted playsinline></video><div class="mira"></div>
      <button class="btn-icone lanterna" hidden aria-label="Lanterna">🔦</button></div>
    <p class="dica" id="st">Aponte para o código de barras atrás do livro.</p>
    <label class="linha-opcao"><input type="checkbox" id="rapido" ${rapido ? 'checked' : ''}> <span><b>Cadastro rápido em série</b><br><small>Salva sozinho ao ler e já espera o próximo livro. Livros não achados ficam como “incompletos” para revisar depois.</small></span></label>
    <label>Localização para os próximos livros<input id="local" placeholder="Ex.: Estante 3, prateleira B" value="${esc(pref.get('local', ''))}"></label>
    <div id="recentes" class="recentes"></div>`;
  const video = $a.querySelector('video'), st = $a.querySelector('#st'), $rec = $a.querySelector('#recentes');
  const $local = $a.querySelector('#local');
  $local.oninput = () => pref.set('local', $local.value);
  $a.querySelector('#rapido').onchange = (e) => pref.set('rapido', e.target.checked);
  const leitor = new Leitor(video, async (cod) => {
    const isbn13 = para13(cod);
    const dup = db.acharPorIsbn(isbn13);
    if (dup) {
      navigator.vibrate?.([60, 60, 60]);
      const ex = dup.exemplares || 1;
      st.innerHTML = `Já cadastrado: <a href="#/livro/${dup.id}">${esc(dup.titulo)}</a> (${ex} ${ex > 1 ? 'exemplares' : 'exemplar'}). <button class="btn" id="mais1">+1 exemplar</button>`;
      st.querySelector('#mais1').onclick = async () => {
        try {
          const l = await db.somarExemplar(dup);
          st.textContent = `“${l.titulo}” agora tem ${l.exemplares} exemplares. Pode ler o próximo.`;
        } catch (e) { erro(e); }
      };
      return;
    }
    if (!pref.get('rapido', false)) {
      leitor.parar();
      return telaForm({ isbn13, localizacao: $local.value }, $a, { buscar: true });
    }
    st.textContent = `Buscando ${formatar(isbn13)}...`;
    const item = document.createElement('div');
    item.className = 'recente';
    item.innerHTML = `<span class="spin"></span><span>${formatar(isbn13)}</span>`;
    $rec.prepend(item);
    try {
      const salvo = await cadastroRapido(isbn13, $local.value);
      item.innerHTML = `${capaHtml(salvo, 'capa mini')}<a href="#/livro/${salvo.id}">${esc(salvo.titulo)}</a>${salvo.incompleto ? '<span class="tag emprestado">incompleto</span>' : '<span class="ok">✓</span>'}`;
      st.textContent = `${estado.livros.size} livros cadastrados. Pode ler o próximo.`;
    } catch (e) {
      item.innerHTML = `<span class="erro">✗ ${formatar(isbn13)}: ${esc(e.message)}</span>`;
    }
  });
  leitor.iniciar().then(() => {
    const b = $a.querySelector('.lanterna');
    if (leitor.temLanterna()) {
      b.hidden = false;
      let on = false;
      b.onclick = () => leitor.lanterna((on = !on));
    }
  }).catch((e) => {
    st.innerHTML = `Não consegui abrir a câmera (${esc(e.name || e.message)}). Verifique a permissão de câmera do navegador, ou use a aba ISBN.`;
  });
  return () => leitor.parar();
}

async function cadastroRapido(isbn13, local) {
  const d = await buscarPorIsbn(isbn13);
  const livro = {
    isbn13, isbn10: para10(isbn13), localizacao: local || null, situacao: 'nao_lido',
  };
  if (d?.encontrado) {
    Object.assign(livro, pick(d, ['titulo', 'subtitulo', 'autores', 'editora', 'ano', 'paginas', 'idioma', 'assuntos', 'sinopse', 'edicao']));
    livro.fonte = d.fontes.join(',');
    livro.incompleto = !livro.autores;
    const capas = await capasValidas(d.capas);
    if (capas[0]) await aplicarCapa(livro, { tipo: 'url', url: capas[0].url });
  } else {
    livro.titulo = `(sem título) ISBN ${formatar(isbn13)}`;
    livro.incompleto = true;
    livro.fonte = 'manual';
  }
  return db.salvarLivro(livro);
}
const pick = (o, ks) => Object.fromEntries(ks.filter((k) => o[k] != null && o[k] !== '').map((k) => [k, o[k]]));

// Decide como guardar a capa escolhida: cópia própria no Storage (preferido) ou link externo
async function aplicarCapa(livro, escolha) {
  if (!escolha || escolha.tipo === 'manter') return;
  const antigo = livro.capa_path;
  if (escolha.tipo === 'remover') {
    livro.capa_path = null; livro.capa_url = null;
    if (antigo) db.removerCapaArquivo(antigo);
    return;
  }
  let blob = escolha.blob;
  if (escolha.tipo === 'url') {
    livro.capa_url = escolha.url;
    blob = await baixarCapa(escolha.url);
  }
  if (blob) {
    try {
      livro.capa_path = await db.enviarCapa(blob, antigo);
      return;
    } catch (e) {
      if (escolha.tipo === 'blob') throw e;
    }
  }
  if (escolha.tipo === 'url' && antigo) { livro.capa_path = null; db.removerCapaArquivo(antigo); }
}

function abaIsbn($a) {
  $a.innerHTML = `<form id="fi" class="cartao"><label>ISBN (10 ou 13 dígitos)<input id="isbn" inputmode="numeric" autocomplete="off" placeholder="978-85-..." autofocus></label>
    <button class="btn-prim">Buscar</button><p class="dica">Dica: no computador, um leitor de código de barras USB também funciona aqui: ele “digita” o número e aperta Enter.</p></form>`;
  $a.querySelector('#fi').onsubmit = (e) => {
    e.preventDefault();
    const v = limpar($a.querySelector('#isbn').value);
    const i13 = para13(v);
    if (!i13) return aviso('ISBN inválido. Confira os dígitos.', 'erro');
    const dup = db.acharPorIsbn(i13);
    if (dup) {
      if (confirm(`Você já tem “${dup.titulo}” (${dup.exemplares || 1} exemplar(es)). Somar mais um exemplar?`)) {
        db.somarExemplar(dup).then((l) => { aviso(`Agora são ${l.exemplares} exemplares.`); ir(`#/livro/${l.id}`); }).catch(erro);
      } else ir(`#/livro/${dup.id}`);
      return;
    }
    telaForm({ isbn13: i13, localizacao: pref.get('local', '') }, $a, { buscar: true });
  };
}

function abaTitulo($a) {
  $a.innerHTML = `<form id="ft" class="cartao"><label>Título e/ou autor<input id="t" placeholder="Ex.: Grande Sertão Veredas Guimarães Rosa" autofocus></label><button class="btn-prim">Buscar na internet</button></form><div id="res" class="resultados"></div>`;
  $a.querySelector('#ft').onsubmit = async (e) => {
    e.preventDefault();
    const $r = $a.querySelector('#res');
    $r.innerHTML = '<p class="dica"><span class="spin"></span> Buscando...</p>';
    const res = await buscarPorTexto($a.querySelector('#t').value);
    if (!res.length) { $r.innerHTML = '<p class="dica">Nada encontrado. Use a aba Manual.</p>'; return; }
    $r.innerHTML = res.map((r, i) => `<button class="item-linha" data-i="${i}">${r.capas[0] ? `<img class="capa mini" src="${esc(r.capas[0])}" referrerpolicy="no-referrer" loading="lazy">` : '<div class="capa mini sem-capa"></div>'}
      <div><b>${esc(r.titulo)}</b><small>${esc(r.autores || '')}</small><small class="cinza">${esc([r.editora, r.ano, r.isbn13 && formatar(r.isbn13)].filter(Boolean).join(' · '))}</small></div></button>`).join('');
    $r.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => {
      const r = res[+b.dataset.i];
      telaForm({ ...pick(r, ['isbn13', 'titulo', 'subtitulo', 'autores', 'editora', 'ano', 'paginas', 'idioma', 'assuntos', 'sinopse']), localizacao: pref.get('local', ''), fonte: r.fonte, _capas: r.capas }, $a, { buscar: !!r.isbn13 });
    }));
  };
}

// ---------- formulário (novo e edição) ----------
function telaForm(livro, alvo, { buscar = false } = {}) {
  const novo = !livro.id;
  if (!alvo) {
    app.innerHTML = `${barra(novo ? 'Novo livro' : 'Editar livro')}<main class="pad" id="form-alvo"></main>`;
    alvo = document.getElementById('form-alvo');
  }
  let escolha = { tipo: 'manter' };
  let candidatos = livro._capas || [];
  const campo = (n, rot, attrs = '') => `<label>${rot}<input name="${n}" value="${esc(livro[n] ?? '')}" ${attrs}></label>`;
  alvo.innerHTML = `<form id="fl" class="form-livro">
    <div class="capa-edicao">
      <div id="capa-atual">${capaHtml(livro, 'capa grande')}</div>
      <div class="capa-botoes">
        <label class="btn">📷 Fotografar capa<input type="file" accept="image/*" capture="environment" hidden id="foto"></label>
        <label class="btn">🖼 Escolher arquivo<input type="file" accept="image/*" hidden id="arq"></label>
        <button type="button" class="btn" id="sem-capa">Sem capa</button>
      </div>
      <div id="candidatos" class="candidatos"></div>
      <div id="outras" class="candidatos"></div>
    </div>
    <p id="busca-st" class="dica"></p>
    ${campo('titulo', 'Título *', 'required')}
    ${campo('subtitulo', 'Subtítulo')}
    ${campo('autores', 'Autores (separe com ;)')}
    ${campo('tradutor', 'Tradução')}
    <div class="grade2">${campo('editora', 'Editora')}${campo('ano', 'Ano', 'inputmode="numeric"')}</div>
    <div class="grade2">${campo('edicao', 'Edição')}${campo('paginas', 'Páginas', 'inputmode="numeric"')}</div>
    <div class="grade2">${campo('isbn13', 'ISBN', 'inputmode="numeric"')}${campo('idioma', 'Idioma')}</div>
    ${campo('colecao', 'Coleção / série')}
    ${campo('assuntos', 'Assuntos (separe com ;)')}
    <div class="grade2">${campo('localizacao', 'Localização na estante')}${campo('exemplares', 'Exemplares', 'type="number" min="1" inputmode="numeric"').replace('value=""', 'value="1"')}</div>
    <div class="grade2"><label>Situação<select name="situacao">${Object.entries(SITUACOES).map(([k, v]) => `<option value="${k}" ${(livro.situacao || 'nao_lido') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label>Avaliação<select name="avaliacao"><option value="">—</option>${[1, 2, 3, 4, 5].map((n) => `<option ${livro.avaliacao == n ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>
    ${campo('emprestado_para', 'Emprestado para')}
    <label>Sinopse<textarea name="sinopse" rows="5">${esc(livro.sinopse || '')}</textarea></label>
    <label>Notas pessoais<textarea name="notas" rows="3">${esc(livro.notas || '')}</textarea></label>
    <div class="acoes fixo">
      <button class="btn-prim" type="submit" id="salvar">Salvar</button>
      ${novo ? '<button class="btn" type="submit" data-proximo>Salvar e ler próximo</button>' : ''}
    </div>
  </form>`;
  const f = alvo.querySelector('#fl');
  const $c = alvo.querySelector('#candidatos'), $atual = alvo.querySelector('#capa-atual');

  const $o = alvo.querySelector('#outras');
  function mostrarCandidatos(lista, $alvo = $c, rotulo = 'Capas encontradas (toque para escolher):') {
    $alvo.innerHTML = lista.length ? `<small>${rotulo}</small>` + lista.map((c) => `<img src="${esc(c.url)}" data-url="${esc(c.url)}" referrerpolicy="no-referrer" title="${c.w}×${c.h}">`).join('') : '';
    $alvo.querySelectorAll('img').forEach((img) => (img.onclick = () => {
      escolha = { tipo: 'url', url: img.dataset.url };
      $atual.innerHTML = `<img class="capa grande" src="${esc(img.dataset.url)}" referrerpolicy="no-referrer">`;
      alvo.querySelectorAll('.candidatos img').forEach((x) => x.classList.toggle('sel', x === img));
    }));
  }
  async function carregarCandidatos(urls, escolherPrimeira) {
    const v = await capasValidas(urls);
    mostrarCandidatos(v);
    if (escolherPrimeira && v[0] && !livro.capa_path && escolha.tipo === 'manter') $c.querySelector('img')?.click();
    if (!v.length && !livro.capa_path && !livro.capa_url) {
      const outras = await capasValidas(await capasDeOutrasEdicoes(f.elements.titulo.value, f.elements.autores.value, f.elements.editora.value));
      mostrarCandidatos(outras, $o, 'Não achei a capa desta edição. Capas de outras edições (podem ser diferentes do seu livro):');
    }
  }
  if (candidatos.length) carregarCandidatos(candidatos, novo);

  async function aoArquivo(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const blob = await abrirEditor(file);
    if (!blob) return;
    escolha = { tipo: 'blob', blob };
    $atual.innerHTML = `<img class="capa grande" src="${URL.createObjectURL(blob)}">`;
    alvo.querySelectorAll('.candidatos img').forEach((x) => x.classList.remove('sel'));
  }
  alvo.querySelector('#foto').onchange = aoArquivo;
  alvo.querySelector('#arq').onchange = aoArquivo;
  alvo.querySelector('#foto').parentElement.addEventListener('pointerdown', () => carregarOpenCV(), { once: true });
  alvo.querySelector('#sem-capa').onclick = () => {
    escolha = { tipo: 'remover' };
    $atual.innerHTML = '<div class="capa grande sem-capa"><span>Sem capa</span></div>';
  };

  if (buscar && livro.isbn13) {
    const st = alvo.querySelector('#busca-st');
    st.innerHTML = '<span class="spin"></span> Buscando dados na internet...';
    buscarPorIsbn(livro.isbn13).then((d) => {
      if (!d?.encontrado) { st.textContent = 'Não achei esse ISBN nas bases públicas. Preencha à mão ou busque pelo título.'; carregarCandidatos(d?.capas || [], true); return; }
      st.textContent = `Dados encontrados (${d.fontes.join(', ')}). Confira e salve.`;
      for (const k of ['titulo', 'subtitulo', 'autores', 'editora', 'ano', 'paginas', 'idioma', 'assuntos', 'sinopse', 'edicao']) {
        const inp = f.elements[k];
        if (inp && !inp.value && d[k]) inp.value = d[k];
      }
      livro.fonte = d.fontes.join(',');
      livro.isbn10 = d.isbn10;
      carregarCandidatos([...candidatos, ...d.capas], true);
    });
  }

  f.onsubmit = async (e) => {
    e.preventDefault();
    const proximo = e.submitter?.hasAttribute('data-proximo');
    const btns = f.querySelectorAll('.acoes button');
    btns.forEach((b) => (b.disabled = true));
    try {
      const dados = Object.fromEntries(new FormData(f));
      delete dados.foto;
      const l = { ...livro, ...dados };
      delete l._capas;
      if (l.isbn13) {
        const i13 = para13(l.isbn13);
        l.isbn13 = i13 || limpar(l.isbn13);
        l.isbn10 = i13 ? para10(i13) : l.isbn10;
      }
      if (l.titulo && !/^\(sem título\)/.test(l.titulo) && l.autores) l.incompleto = false;
      if (!l.fonte) l.fonte = 'manual';
      await aplicarCapa(l, escolha);
      const salvo = await db.salvarLivro(l);
      if (l.localizacao) pref.set('local', l.localizacao);
      aviso(novo ? 'Livro cadastrado!' : 'Alterações salvas.');
      if (proximo) { pref.set('aba', 'scan'); location.hash === '#/novo' ? navegar() : ir('#/novo'); }
      else ir(`#/livro/${salvo.id}`);
    } catch (err) {
      erro(err);
      btns.forEach((b) => (b.disabled = false));
    }
  };
}

// ---------- tela: resumo com gráficos ----------
function contar(livros, valores) {
  const m = new Map();
  for (const l of livros) {
    const vistos = new Set();
    for (let v of valores(l)) {
      v = String(v ?? '').trim();
      if (!v) continue;
      const k = norm(v);
      if (vistos.has(k)) continue;
      vistos.add(k);
      const e = m.get(k) || { rotulo: v, n: 0 };
      e.n++;
      m.set(k, e);
    }
  }
  return [...m.values()];
}
const separar = (t) => String(t || '').split(/[;,/]/).map((x) => x.trim()).filter(Boolean);

function graficoBarras(titulo, itens, { busca, max = 12, ordenar = true, nota = '' } = {}) {
  if (ordenar) itens.sort((a, b) => b.n - a.n || a.rotulo.localeCompare(b.rotulo, 'pt'));
  let lista = itens.slice(0, max);
  const resto = itens.slice(max).reduce((s, x) => s + x.n, 0);
  if (resto) lista = [...lista, { rotulo: `Outros (${itens.length - max})`, n: resto, outros: true }];
  const maior = Math.max(1, ...lista.map((x) => x.n));
  if (!lista.length) return '';
  return `<section class="cartao grafico"><h3>${esc(titulo)}</h3>${nota ? `<p class="dica">${esc(nota)}</p>` : ''}
    <div class="barras" role="table">${lista.map((x) => `
      <a class="barra-linha" role="row" ${busca && !x.outros ? `href="#/" data-q="${esc(busca(x.rotulo))}"` : ''} title="${esc(x.rotulo)}: ${x.n} livro${x.n > 1 ? 's' : ''}">
        <span class="barra-rotulo" role="cell">${esc(x.rotulo)}</span>
        <span class="barra-trilho" role="cell"><span class="barra-fill${x.outros ? ' outros' : ''}" style="width:${(x.n / maior) * 100}%"></span></span>
        <span class="barra-valor" role="cell">${x.n}</span>
      </a>`).join('')}</div></section>`;
}

function telaResumo() {
  const ls = [...estado.livros.values()];
  const exemplares = ls.reduce((s, l) => s + (l.exemplares || 1), 0);
  const n = (f) => ls.filter(f).length;
  const lidos = n((l) => l.situacao === 'lido');
  const q = (campo) => (v) => `${campo}:"${v}"`;
  const decadas = contar(ls.filter((l) => l.ano), (l) => [`${Math.floor(l.ano / 10) * 10}s`]).sort((a, b) => a.rotulo.localeCompare(b.rotulo));
  app.innerHTML = `${barra('Resumo')}<main class="pad">
    <div class="numeros">
      <div class="numero"><b>${ls.length}</b><span>títulos</span></div>
      <div class="numero"><b>${exemplares}</b><span>exemplares</span></div>
      <div class="numero"><b>${ls.length ? Math.round((lidos / ls.length) * 100) : 0}%</b><span>lidos (${lidos})</span></div>
      <div class="numero"><b>${n((l) => l.situacao === 'emprestado')}</b><span>emprestados</span></div>
    </div>
    ${graficoBarras('Assuntos', contar(ls, (l) => separar(l.assuntos)), { busca: q('assunto'), nota: n((l) => !l.assuntos) ? `${n((l) => !l.assuntos)} livros sem assunto cadastrado.` : '' })}
    ${graficoBarras('Situação', Object.entries(SITUACOES).map(([k, v]) => ({ rotulo: v, n: n((l) => l.situacao === k) })).filter((x) => x.n), { busca: q('situacao'), ordenar: false })}
    ${graficoBarras('Autores com mais livros', contar(ls, (l) => separar(l.autores)), { busca: q('autor'), max: 10 })}
    ${graficoBarras('Editoras', contar(ls, (l) => [l.editora]), { busca: q('editora'), max: 10 })}
    ${graficoBarras('Ano de publicação (por década)', decadas, { ordenar: false, max: 30 })}
    ${graficoBarras('Localização', contar(ls, (l) => [l.localizacao]), { busca: q('local'), max: 15 })}
    ${graficoBarras('Idioma', contar(ls, (l) => [l.idioma]), { busca: q('idioma'), max: 8 })}
    <p class="dica">Toque numa barra para ver os livros daquele grupo.</p>
  </main>`;
  app.querySelectorAll('[data-q]').forEach((a) => (a.onclick = () => { pref.set('q', a.dataset.q); pref.set('sit', ''); }));
}

// ---------- temas ----------
const TEMAS = {
  petroleo: ['Azul-petróleo', '#0f6b74'], azul: ['Azul', '#2952a3'], verde: ['Verde', '#2b7a4b'], roxo: ['Roxo', '#5b3fa8'],
  vinho: ['Vinho', '#8e2a4a'], laranja: ['Laranja', '#b4500f'], grafite: ['Grafite', '#374151'],
};
function aplicarTema(t) {
  if (!TEMAS[t]) t = 'petroleo';
  if (t === 'petroleo') delete document.documentElement.dataset.tema;
  else document.documentElement.dataset.tema = t;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', TEMAS[t][1]);
}
aplicarTema(pref.get('tema', 'petroleo'));

// ---------- tela: mais opções ----------
function telaMais() {
  const ls = [...estado.livros.values()];
  const n = (f) => ls.filter(f).length;
  app.innerHTML = `${barra('Mais opções')}<main class="pad">
    <div class="cartao"><h3>Resumo</h3>
      <p>${ls.length} títulos · ${ls.reduce((s, l) => s + (l.exemplares || 1), 0)} exemplares · ${n((l) => l.situacao === 'lido')} lidos · ${n((l) => l.situacao === 'emprestado')} emprestados · ${n((l) => l.incompleto)} incompletos · ${n((l) => !l.capa_path && !l.capa_url)} sem capa</p>
      <p class="cinza">Conectado como ${esc(estado.usuario.email)}</p></div>
    <div class="cartao"><h3>Cor do app</h3><div class="temas">${Object.entries(TEMAS).map(([k, [nome, cor]]) => `<button class="tema${pref.get('tema', 'petroleo') === k ? ' sel' : ''}" data-tema="${k}" style="background:${cor}" title="${nome}" aria-label="${nome}"></button>`).join('')}</div></div>
    <div class="cartao"><h3>Exportar e backup</h3>
      <button class="btn" id="csv">Baixar planilha (CSV)</button>
      <button class="btn" id="json">Baixar backup completo (JSON)</button>
      <label class="btn">Importar backup (JSON)<input type="file" accept=".json,application/json" hidden id="imp"></label></div>
    <div class="cartao"><h3>Sincronização</h3><button class="btn" id="sync">Sincronizar agora</button></div>
    <div class="cartao"><button class="btn-perigo" id="sair">Sair da conta</button></div>
    <p class="cinza pad">Busca: digite qualquer palavra para procurar em todos os campos. Para um campo específico use
    <code>autor:</code>, <code>titulo:</code>, <code>editora:</code>, <code>assunto:</code>, <code>local:</code>, <code>isbn:</code>, <code>ano:</code>, <code>notas:</code>, <code>situacao:</code>. Use aspas para frases: <code>autor:"machado de assis"</code>.</p>
  </main>`;
  const baixar = (nome, tipo, txt) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([txt], { type: tipo }));
    a.download = nome;
    a.click();
  };
  app.querySelectorAll('[data-tema]').forEach((b) => (b.onclick = () => {
    pref.set('tema', b.dataset.tema);
    aplicarTema(b.dataset.tema);
    app.querySelectorAll('.tema').forEach((x) => x.classList.toggle('sel', x === b));
  }));
  const hoje = new Date().toISOString().slice(0, 10);
  document.getElementById('csv').onclick = () => {
    const cols = ['titulo', 'subtitulo', 'autores', 'tradutor', 'editora', 'ano', 'edicao', 'paginas', 'idioma', 'isbn13', 'isbn10', 'colecao', 'assuntos', 'localizacao', 'exemplares', 'situacao', 'emprestado_para', 'avaliacao', 'notas', 'sinopse'];
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const linhas = [cols.join(';'), ...ls.sort(ORDENS.titulo).map((l) => cols.map((c) => q(c === 'situacao' ? SITUACOES[l[c]] : l[c])).join(';'))];
    baixar(`biblioteca-${hoje}.csv`, 'text/csv;charset=utf-8', '﻿' + linhas.join('\r\n'));
  };
  document.getElementById('json').onclick = () => baixar(`biblioteca-backup-${hoje}.json`, 'application/json', JSON.stringify(ls, null, 1));
  document.getElementById('imp').onchange = async (e) => {
    try {
      const dados = JSON.parse(await e.target.files[0].text());
      if (!Array.isArray(dados) || !confirm(`Importar ${dados.length} livros? Livros com o mesmo ISBN já cadastrados serão pulados.`)) return;
      let ok = 0, pulados = 0;
      for (const l of dados) {
        if (l.isbn13 && db.acharPorIsbn(l.isbn13)) { pulados++; continue; }
        const { id, user_id, criado_em, atualizado_em, capa_path, ...resto } = l;
        await db.salvarLivro(resto);
        ok++;
      }
      aviso(`${ok} importados, ${pulados} pulados.`);
    } catch (err) { erro(err); }
  };
  document.getElementById('sync').onclick = async () => {
    try {
      await db.sincronizar(true);
      aviso(`Sincronizado: ${estado.livros.size} livros.`);
      telaMais();
    } catch (e) { erro(e); }
  };
  document.getElementById('sair').onclick = async () => {
    if (!confirm('Sair da conta neste aparelho?')) return;
    await db.sair();
    navegar();
  };
}

// ---------- início ----------
let ultimoErroSync = '';
function falhaSync(e) {
  console.warn('sync', e);
  const msg = e?.message || String(e);
  if (msg === ultimoErroSync) return;
  ultimoErroSync = msg;
  if (/JWT|token|expired/i.test(msg)) aviso('Sua sessão expirou. Saia e entre de novo (menu ⋯).', 'erro');
  else aviso('Não consegui sincronizar com o servidor: ' + msg, 'erro');
}

async function iniciarDados() {
  await db.carregarLocal();
  try {
    await db.sincronizar();
  } catch (e) { falhaSync(e); }
  window.dispatchEvent(new Event('dados-atualizados'));
}

async function iniciar() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
  if (db.configurado) {
    await db.sessaoAtual();
    if (estado.usuario) {
      await db.carregarLocal();
      navegar();
      iniciarDados();
      setInterval(() => document.visibilityState === 'visible' && db.sincronizar().then(() => window.dispatchEvent(new Event('dados-atualizados'))).catch(falhaSync), 60000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') db.sincronizar().then(() => window.dispatchEvent(new Event('dados-atualizados'))).catch(falhaSync);
      });
      return;
    }
  }
  navegar();
}
iniciar();
