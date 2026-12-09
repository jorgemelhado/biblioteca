-- Biblioteca: esquema do banco no Supabase
-- Cole este arquivo inteiro em: Supabase > SQL Editor > New query > Run

create table if not exists public.livros (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  isbn13        text,
  isbn10        text,
  titulo        text not null,
  subtitulo     text,
  autores       text,          -- separados por ";"
  tradutor      text,
  editora       text,
  ano           int,
  edicao        text,
  paginas       int,
  idioma        text,
  assuntos      text,          -- separados por ";"
  colecao       text,
  sinopse       text,
  localizacao   text,          -- ex.: "Estante 3, prateleira B"
  exemplares    int not null default 1 check (exemplares >= 1),
  situacao      text not null default 'nao_lido'
                check (situacao in ('nao_lido','lendo','lido','emprestado','desejado')),
  emprestado_para text,
  avaliacao     int check (avaliacao between 0 and 5),
  notas         text,
  capa_url      text,          -- capa da internet (link externo)
  capa_path     text,          -- capa guardada no Storage (bucket "capas")
  fonte         text,          -- de onde vieram os dados (brasilapi, google, openlibrary, manual)
  incompleto    boolean not null default false,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

-- para bancos criados antes desta coluna existir
alter table public.livros add column if not exists exemplares int not null default 1;

create index if not exists livros_user_idx on public.livros (user_id, atualizado_em);
create index if not exists livros_isbn13_idx on public.livros (user_id, isbn13);

create or replace function public.livros_touch() returns trigger
language plpgsql as $$
begin
  new.atualizado_em := now();
  return new;
end $$;

drop trigger if exists livros_touch on public.livros;
create trigger livros_touch before update on public.livros
for each row execute function public.livros_touch();

-- Exclusões ficam registradas para sincronizar outros aparelhos
create table if not exists public.livros_excluidos (
  id         uuid primary key,
  user_id    uuid not null default auth.uid(),
  excluido_em timestamptz not null default now()
);

create or replace function public.livros_log_delete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.livros_excluidos (id, user_id) values (old.id, old.user_id)
  on conflict (id) do update set excluido_em = now();
  return old;
end $$;

drop trigger if exists livros_log_delete on public.livros;
create trigger livros_log_delete after delete on public.livros
for each row execute function public.livros_log_delete();

-- Segurança: cada usuário só enxerga e altera os próprios livros
alter table public.livros enable row level security;
alter table public.livros_excluidos enable row level security;

drop policy if exists "livros do dono" on public.livros;
create policy "livros do dono" on public.livros
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "exclusoes do dono" on public.livros_excluidos;
create policy "exclusoes do dono" on public.livros_excluidos
  for select to authenticated using (user_id = auth.uid());

-- Projetos novos do Supabase não liberam tabelas novas para a API automaticamente
grant select, insert, update, delete on public.livros to authenticated;
grant select on public.livros_excluidos to authenticated;
-- usado pelo backup semanal (chave secret)
grant select on public.livros to service_role;

-- Armazenamento das fotos de capa
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('capas', 'capas', true, 1048576, array['image/webp','image/jpeg','image/png'])
on conflict (id) do nothing;

drop policy if exists "capas: enviar na propria pasta" on storage.objects;
create policy "capas: enviar na propria pasta" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'capas' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "capas: alterar na propria pasta" on storage.objects;
create policy "capas: alterar na propria pasta" on storage.objects
  for update to authenticated
  using (bucket_id = 'capas' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "capas: apagar na propria pasta" on storage.objects;
create policy "capas: apagar na propria pasta" on storage.objects
  for delete to authenticated
  using (bucket_id = 'capas' and (storage.foldername(name))[1] = auth.uid()::text);

-- Função usada pelo "ping" semanal (GitHub Actions) para o projeto não pausar
create or replace function public.ping() returns text
language sql security definer set search_path = public as $$ select 'ok' $$;
grant execute on function public.ping() to anon;
