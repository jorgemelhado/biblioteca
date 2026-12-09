// Utilidades de ISBN: limpeza, validação e conversão 10 <-> 13

export function limpar(txt) {
  return String(txt || '').toUpperCase().replace(/[^0-9X]/g, '');
}

export function valido10(s) {
  if (!/^\d{9}[\dX]$/.test(s)) return false;
  let soma = 0;
  for (let i = 0; i < 10; i++) soma += (s[i] === 'X' ? 10 : +s[i]) * (10 - i);
  return soma % 11 === 0;
}

export function valido13(s) {
  if (!/^\d{13}$/.test(s)) return false;
  let soma = 0;
  for (let i = 0; i < 13; i++) soma += +s[i] * (i % 2 ? 3 : 1);
  return soma % 10 === 0;
}

export function para13(s) {
  s = limpar(s);
  if (valido13(s)) return s;
  if (!valido10(s)) return null;
  const base = '978' + s.slice(0, 9);
  let soma = 0;
  for (let i = 0; i < 12; i++) soma += +base[i] * (i % 2 ? 3 : 1);
  return base + ((10 - (soma % 10)) % 10);
}

export function para10(s) {
  s = limpar(s);
  if (valido10(s)) return s;
  if (!valido13(s) || !s.startsWith('978')) return null;
  const base = s.slice(3, 12);
  let soma = 0;
  for (let i = 0; i < 9; i++) soma += +base[i] * (10 - i);
  const d = (11 - (soma % 11)) % 11;
  return base + (d === 10 ? 'X' : d);
}

// Código de barras de livro: EAN-13 começando com 978 ou 979
export function ehCodigoDeLivro(s) {
  return /^97[89]\d{10}$/.test(s) && valido13(s);
}

export function formatar(s13) {
  if (!s13) return '';
  return s13.length === 13 ? `${s13.slice(0, 3)}-${s13.slice(3, 12)}-${s13.slice(12)}` : s13;
}
