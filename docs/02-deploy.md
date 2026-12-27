# 公開手順

順番に行えば、新しい環境にも同じものを作れます。**現在の環境では、1の「データベース」と「サーバー処理」は設定済みです。**

## 0. GitHubにソースを置く

1. 使うアカウントで [GitHub Desktop](https://desktop.github.com/) にサインインする。
2. 受け取ったzipを展開し、中の `studio-management` フォルダを **File → Add local repository** で選ぶ。まだリポジトリではないと表示されたら **create a repository** を押して作成する。
3. **Publish repository** を押し、**Keep this code private にチェックを付けたまま**公開する。

`.github` フォルダも必ず含めてください。リリースと自動バックアップの設定が入っています。

## 1. Supabase

### データベース

新しいプロジェクトに作る場合は、`supabase/migrations/` の5つのファイルを番号順に、SQL Editor で実行します。コマンドを使う場合は次のとおりです。

```sh
npx supabase login
npx supabase link --project-ref <プロジェクトのref>
npx supabase db push
```

テーブル、RLS、画像の保存場所まで、このSQLですべて作られます。

### サーバー処理

```sh
npx supabase functions deploy admin-members --no-verify-jwt
```

`--no-verify-jwt` は、この処理が自分でログインと権限を確認しているために付けます。必要な鍵は Supabase が自動で渡すので、登録は不要です。

### 認証の設定

管理画面の Authentication で次の2つを変更します。

1. **Sign In / Providers** で「Allow new users to sign up」をオフにする。オンのままでも、代表者が登録していない人は何も見られませんが、不要なアカウントを作らせないために止めます。
2. 同じ画面の **Email** で、パスワードの最小文字数を 10 にする。

## 2. Web版（Cloudflare Pages）

### 環境変数

| 名前 | 値 |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase の Project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Publishable key（`sb_publishable_` で始まるもの） |
| `VITE_DOWNLOAD_URL` | 任意。Windows版の配布ページ。設定画面にリンクが出る |

`sb_secret_` で始まる鍵や service_role の鍵は、画面側に絶対に設定しないでください。すべての権限を無視できる鍵です。

### 方法A: GitHubとつなぐ（おすすめ。以後は自動で更新される）

1. Cloudflare の **Workers & Pages** で **Create application** を押し、Pages の Git 接続を選ぶ。
2. `studio-management` リポジトリを選ぶ。
3. Build command に `npm run build`、Build output directory に `dist` を入れる。
4. 上の環境変数を登録して公開する。

以後は、`main` に変更を入れるたびに自動で公開されます。

### 方法B: ファイルを置く

1. `.env.production.local` に環境変数を書き、`npm run build` を実行する。
2. **Workers & Pages** → **Create application** → **Get started** → **Drag and drop your files** で、`dist` フォルダを置く。

この方法で作ったサイトは、後からGitHub接続に切り替えられません。切り替えるときは新しく作ります。

どちらの方法でも、セキュリティ用のヘッダー（`public/_headers`）は自動で適用されます。

## 3. 代表者の登録

[03-admin-setup.md](03-admin-setup.md) に進みます。

## 4. Windows版と自動バックアップ

[08-windows.md](08-windows.md) と [05-backup.md](05-backup.md) の「自動バックアップ」を設定します。
