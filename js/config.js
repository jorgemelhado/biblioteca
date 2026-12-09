// Configuração do app. Preencha com os dados do seu projeto no Supabase:
// Supabase > Project Settings > API (ou "Data API")
// A chave "anon"/"publishable" pode ficar pública: quem protege os dados é o login + as regras do schema.sql.
export const CONFIG = {
  SUPABASE_URL: 'https://SEU-PROJETO.supabase.co',
  SUPABASE_ANON_KEY: 'COLE-AQUI-A-CHAVE-ANON',
  // Opcional: chave da Google Books API, aumenta o limite diário de consultas
  GOOGLE_BOOKS_API_KEY: '',
};
