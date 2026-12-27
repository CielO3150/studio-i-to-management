#!/usr/bin/env bash
# 全データ(ログイン情報を含む)を SQL として標準出力に書き出す。接続先は SUPABASE_DB_URL。
# 復元先は、migrations を適用した直後の新しい Supabase プロジェクト。手順は docs/05-backup.md を参照。
set -euo pipefail
echo 'begin;'
echo 'set session_replication_role = replica;'
echo 'truncate public.fields cascade;'
pg_dump "$SUPABASE_DB_URL" --data-only --no-owner --no-privileges --schema=public | grep -vE '^\\(un)?restrict '
pg_dump "$SUPABASE_DB_URL" --data-only --no-owner --no-privileges --table=auth.users --table=auth.identities | grep -vE '^\\(un)?restrict '
echo 'set session_replication_role = default;'
echo 'commit;'
echo '-- バックアップ終わり'
