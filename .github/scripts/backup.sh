#!/usr/bin/env bash
# Backup semanal: baixa todos os livros e as fotos de capa do Supabase,
# compacta e CRIPTOGRAFA com a senha guardada no segredo BACKUP_SENHA.
# O repositório é público: nada sai daqui sem criptografia.
set -euo pipefail

: "${SUPABASE_SECRET_KEY:?Falta o segredo SUPABASE_SECRET_KEY no repositório}"
: "${BACKUP_SENHA:?Falta o segredo BACKUP_SENHA no repositório}"
URL=${SUPABASE_URL_TESTE:-}
[ -n "$URL" ] || URL=$(grep -oP "SUPABASE_URL:\s*'\K[^']+" js/config.js)
H=(-H "apikey: $SUPABASE_SECRET_KEY")
DIA=$(date -u +%Y-%m-%d)
DIR=$(mktemp -d)/biblioteca-backup-$DIA
mkdir -p "$DIR/capas"

# 1) livros, de 1000 em 1000
echo '[]' > "$DIR/livros.json"
OFF=0
while :; do
  COD=$(curl -sS -o "$DIR/pagina.json" -w '%{http_code}' "${H[@]}" "$URL/rest/v1/livros?select=*&order=criado_em.asc&limit=1000&offset=$OFF")
  if [ "$COD" != 200 ]; then echo "Erro $COD ao ler os livros:"; cat "$DIR/pagina.json"; echo; exit 1; fi
  N=$(jq length "$DIR/pagina.json")
  jq -s '.[0] + .[1]' "$DIR/livros.json" "$DIR/pagina.json" > "$DIR/tmp.json" && mv "$DIR/tmp.json" "$DIR/livros.json"
  [ "$N" -lt 1000 ] && break
  OFF=$((OFF + 1000))
done
rm -f "$DIR/pagina.json"
TOTAL=$(jq length "$DIR/livros.json")
echo "Livros: $TOTAL"

# 2) fotos de capa guardadas no Storage (só as referenciadas pelos livros)
jq -r '.[] | select(.capa_path != null) | .capa_path' "$DIR/livros.json" | while read -r P; do
  mkdir -p "$DIR/capas/$(dirname "$P")"
  curl -fsS "${H[@]}" "$URL/storage/v1/object/capas/$P" -o "$DIR/capas/$P" || echo "aviso: não baixei $P"
done
echo "Capas: $(find "$DIR/capas" -type f | wc -l)"

# 3) compacta e criptografa
tar -czf - -C "$(dirname "$DIR")" "$(basename "$DIR")" \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_SENHA \
  > "biblioteca-backup-$DIA.tar.gz.enc"
ls -la "biblioteca-backup-$DIA.tar.gz.enc"
echo "ARQUIVO=biblioteca-backup-$DIA.tar.gz.enc" >> "$GITHUB_ENV"
