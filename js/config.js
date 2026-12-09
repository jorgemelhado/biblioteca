// Configuração do app. Preencha com os dados do seu projeto no Supabase:
// Supabase > Project Settings > API (ou "Data API")
// A chave "anon"/"publishable" pode ficar pública: quem protege os dados é o login + as regras do schema.sql.
export const CONFIG = {
  SUPABASE_URL: 'https://wpkyssfznlemshuvjnwz.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_-vHnD6ZzAtdAY-O0kBaesQ_Ox0l0TRn',
  // Opcional: chave da Google Books API, aumenta o limite diário de consultas
  GOOGLE_BOOKS_API_KEY: '',
};
