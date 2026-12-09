# Biblioteca

Sistema para cadastrar e consultar os livros da biblioteca pessoal. Funciona no navegador do computador e
pode ser instalado no celular como app. Custo zero: site no GitHub Pages, dados e capas no plano gratuito do Supabase.

## O que ele faz

- **Cadastro pelo código de barras**: a câmera do celular lê o ISBN e o app busca título, autores, editora, ano,
  páginas, assuntos, sinopse e capa (BrasilAPI, Google Books e Open Library).
- **Cadastro rápido em série**: liga a opção, vai passando os livros na frente da câmera e o app salva sozinho.
  Os que não forem achados na internet ficam marcados como “incompletos” para revisar depois.
- **Outras formas**: digitar o ISBN (ou usar um leitor USB no computador), buscar pelo título/autor, ou preencher à mão.
- **Capa**: escolhe entre as capas achadas na internet ou fotografa o livro. A foto passa por um editor que
  detecta as bordas, corrige a perspectiva (dá para arrastar os 4 cantos), reduz reflexo e realça cores.
- **Busca em todos os campos**, sem diferenciar acentos. Também aceita campos específicos:
  `autor:rosa`, `titulo:sertao`, `editora:companhia`, `assunto:poesia`, `local:"estante 3"`, `isbn:978...`,
  `ano:1956`, `notas:presente`, `situacao:emprestado`.
- Localização na estante, situação (lido, lendo, emprestado...), avaliação, notas, aviso de livro repetido.
- Exporta planilha (CSV, abre no Excel) e backup completo (JSON). Funciona sem internet para consulta.

## Configuração (uma vez só, uns 15 minutos)

### 1. Supabase (banco de dados e fotos)

1. Entre em <https://supabase.com> e clique em **Start your project** (pode entrar com a conta do GitHub).
2. Crie um projeto (**New project**): dê um nome, crie uma senha do banco (guarde-a) e escolha a região
   **South America (São Paulo)**. Plano **Free**.
3. No menu da esquerda, abra **SQL Editor**, clique em **New query**, cole todo o conteúdo do arquivo
   [`supabase/schema.sql`](supabase/schema.sql) e clique em **Run**. Deve aparecer “Success”.
4. Em **Project Settings › API Keys** (ou **Data API**), copie:
   - a **Project URL** (algo como `https://abcdxyz.supabase.co`);
   - a chave **anon public** ou **publishable** (essa chave pode ficar pública; os dados ficam protegidos pelo login).
5. Em **Authentication › URL Configuration**, coloque em **Site URL** o endereço do site
   (`https://SEU-USUARIO.github.io/biblioteca/`).

### 2. Colocar as chaves no app

Edite o arquivo [`js/config.js`](js/config.js) e troque `SUPABASE_URL` e `SUPABASE_ANON_KEY` pelos valores copiados.

### 3. Publicar no GitHub Pages

No repositório, vá em **Settings › Pages**, em **Source** escolha **Deploy from a branch**, branch **main**,
pasta **/ (root)**, e salve. Em um ou dois minutos o site estará em `https://SEU-USUARIO.github.io/biblioteca/`.

### 4. Criar sua conta e fechar o cadastro

1. Abra o site, digite seu e-mail e uma senha e toque em **Primeiro acesso? Criar conta**.
   Se o Supabase pedir confirmação, clique no link que chegar no seu e-mail e depois entre.
2. Depois de entrar, volte ao Supabase em **Authentication › Sign In / Providers** e **desligue**
   “Allow new users to sign up”. Assim ninguém mais consegue criar conta no seu sistema.

### 5. Instalar no celular

- **Android (Chrome)**: abra o site, toque no menu ⋮ › **Instalar app** (ou “Adicionar à tela inicial”).
- **iPhone (Safari)**: abra o site, toque em Compartilhar › **Adicionar à Tela de Início**.

Na primeira leitura de código de barras o navegador pede permissão para usar a câmera: autorize.

## Manter o plano gratuito ativo

O Supabase gratuito pausa projetos sem uso por 7 dias. O workflow
[`.github/workflows/manter-ativo.yml`](.github/workflows/manter-ativo.yml) faz uma consulta simples duas vezes por
semana para evitar isso. Ele roda sozinho; em **Actions** dá para rodá-lo manualmente também.
Se mesmo assim o projeto pausar, é só entrar no painel do Supabase e clicar em **Restore** (os dados não se perdem).

## Backup semanal automático

Todo domingo de madrugada o GitHub baixa todos os livros e as fotos de capa, compacta e **criptografa** com uma senha
sua. O arquivo fica guardado por 90 dias em **Actions › Backup semanal › (execução) › Artifacts**.
Como o repositório é público, o backup só existe criptografado.

Configuração (uma vez): em **Settings › Secrets and variables › Actions › New repository secret**, crie:

- `SUPABASE_SECRET_KEY`: a chave **secret** (ou `service_role`) do Supabase, em Project Settings › API Keys.
  Ela só fica guardada no GitHub; nunca coloque essa chave no código.
- `BACKUP_SENHA`: uma senha longa que você vai guardar num lugar seguro. Sem ela o backup não abre.

Para testar na hora: **Actions › Backup semanal › Run workflow**.

Para restaurar: baixe o artifact, descompacte o .zip e, no Terminal do Mac:

```
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in biblioteca-backup-AAAA-MM-DD.tar.gz.enc | tar -xzf -
```

Ele pede a senha. Dentro da pasta estão `livros.json` (pode ser importado em **⋯ › Importar backup**) e as fotos em `capas/`.

## Limites do plano gratuito (dezembro de 2026)

- Banco: 500 MB. 1.500 livros ocupam poucos MB.
- Arquivos: 1 GB. As capas são comprimidas para uns 50 a 100 KB cada: 1.500 capas ficam em torno de 120 MB.
- Google Books sem chave tem limite diário de consultas por aparelho. Se aparecer muito “não encontrado” num dia
  de cadastro intenso, crie uma chave gratuita no Google Cloud e coloque em `GOOGLE_BOOKS_API_KEY` no `js/config.js`.

## Dicas para fotografar capas

- Luz indireta (perto de uma janela, sem sol direto) e sem flash.
- Fotografe de frente, com o livro sobre uma superfície de cor diferente da capa: ajuda a detectar as bordas.
- O editor reduz bastante o reflexo, mas brilho muito forte de capa plastificada não some por completo.
  Incline levemente o livro até o reflexo sair da capa antes de fotografar.

## Estrutura

```
index.html            página única do app
css/app.css           visual
js/app.js             telas, busca e cadastro
js/db.js              Supabase + cópia local (IndexedDB) para busca instantânea e uso offline
js/lookup.js          busca de dados por ISBN e por título
js/scanner.js         leitor de código de barras pela câmera
js/photo.js           editor da foto da capa (OpenCV.js)
js/isbn.js            validação e conversão de ISBN
sw.js                 funcionamento offline e instalação como app
supabase/schema.sql   tabelas e regras de segurança
vendor/               bibliotecas usadas (supabase-js, barcode-detector/zxing-wasm, OpenCV.js) e suas licenças
```
