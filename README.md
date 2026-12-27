# I-TO

インディーゲーム開発スタジオ向けの業務管理システムです。複数のゲームタイトルと複数のメンバーを、Webブラウザ・スマートフォン・Windows用ソフトから同時に管理できます。

![ホーム](docs/images/home.png)

## 文書

| 知りたいこと | 文書 |
| --- | --- |
| 構成、データベース、権限 | [docs/01-design.md](docs/01-design.md) |
| 公開の手順 | [docs/02-deploy.md](docs/02-deploy.md) |
| 最初の代表者の登録 | [docs/03-admin-setup.md](docs/03-admin-setup.md) |
| メンバーの追加・停止・再発行 | [docs/04-members.md](docs/04-members.md) |
| バックアップと復元 | [docs/05-backup.md](docs/05-backup.md) |
| 日々の使い方と運用 | [docs/06-manual.md](docs/06-manual.md) |
| テスト項目と結果 | [docs/07-tests.md](docs/07-tests.md) |
| Windows版の配布と更新 | [docs/08-windows.md](docs/08-windows.md) |
| 1.0.0 から 1.1.1 への更新 | [docs/09-update-1.1.md](docs/09-update-1.1.md) |

## 構成

| 場所 | 内容 |
| --- | --- |
| `src/` | 画面（React、TypeScript、Tailwind CSS） |
| `supabase/migrations/` | データベースの構築用SQL（番号順に適用） |
| `supabase/functions/admin-members/` | アカウントの発行・停止を行うサーバー処理 |
| `electron/`、`electron-builder.yml` | Windows版の本体とインストーラーの設定 |
| `.github/workflows/` | Windows版のリリースと自動バックアップ |
| `tests/` | サーバー側・画面操作・Windows版起動のテスト |

## 開発

Node.js 22以上と Docker が必要です。

```sh
npm ci
npx supabase start            # 手元に試験用のSupabaseを起動（migrations も適用される）
npx supabase status           # 表示された API URL と Publishable key を .env.local に書く（.env.example を参照）
npm run dev                   # http://localhost:5173
```

テストの実行方法は [docs/07-tests.md](docs/07-tests.md) にあります。
