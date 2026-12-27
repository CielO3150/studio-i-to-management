# Windows版の配布と更新

Windows 10・11（64ビット）で動きます。中身はWeb版と同じ画面で、同じデータを使います。

## インストール（メンバー向け）

1. 配布された `studio-management-setup-x.x.x.exe` を開く。
2. 「WindowsによってPCが保護されました」と出たら、**詳細情報 → 実行** を押す。有料のコード署名をしていないために出る表示です。**必ず社内で案内された配布元から入手したファイルだけ**に行ってください。
3. インストールする場所を選ぶ。選んだ場所に **I-TO Software** フォルダが作られ、その中に入る。管理者の権限が必要な場所（`C:\Program Files` など）は選べない。
4. 終わると、デスクトップに「I-TO」のアイコンができる。

## 更新

- 起動時と4時間ごとに、新しいバージョンを自動で確認し、裏側でダウンロードします。
- 準備ができると画面の上に知らせが出ます。「再起動して更新」を押すか、ソフトを終了すると入れ替わります。
- 自動更新では、最初に選んだ場所のまま入れ替わります。場所を変えるときは、インストーラーを開き直して選びます。
- **設定 → アプリ** で、いまのバージョンの確認と、手動での更新確認ができます。

## 新しい版を配る（管理者向け）

### 最初に1回だけ行う設定

1. GitHub で公開リポジトリ `studio-management-releases` を作る（README を追加して作成する。空のままだとリリースを作れない）。ここにはインストーラーだけを置く。
2. GitHub の **Settings → Developer settings → Fine-grained tokens** で鍵を作る。対象は `studio-management-releases` だけ、権限は **Contents: Read and write** だけにする。
3. `studio-management` の **Settings → Secrets and variables → Actions** に登録する。

   | 種類 | 名前 | 値 |
   | --- | --- | --- |
   | Secret | `RELEASE_TOKEN` | 2で作った鍵 |
   | Variable | `RELEASE_REPO` | `アカウント名/studio-management-releases` |
   | Variable | `VITE_SUPABASE_URL` | Supabase の Project URL |
   | Variable | `VITE_SUPABASE_PUBLISHABLE_KEY` | Publishable key |

鍵には期限があります。期限が切れると公開に失敗するので、作り直して登録し直します。

### 最初の公開（1.0.0）

`package.json` のバージョンは 1.0.0 になっているので、`v1.0.0` のタグを付けて送ります。

- **GitHub Desktop**: 「History」で最新の変更を右クリックし、「Create Tag」で `v1.0.0` と入れて「Push origin」を押す。
- **コマンド**: `git tag v1.0.0` と `git push origin v1.0.0` を実行する。

### 2回目以降の手順

`package.json` のバージョンと同じ番号のタグを付けて送ります。

- **GitHub Desktop**: 変更をコミットして「Push origin」を押し、「History」でその変更を右クリックして「Create Tag」、もう一度「Push origin」を押す。
- **コマンド**: `npm version patch` でコミットとタグを作り、`git push --follow-tags` を実行する。

GitHub Actions がWindows上で組み立て、起動を確認してから公開します。10分ほどで、各メンバーのソフトに更新が届くようになります。

配布先は変数 `RELEASE_REPO` だけで決まります。すでに配ったソフトは元の場所を見に行くため、公開後の変更は避けてください。
