# 劇団はたらきばち公式サイト

劇団はたらきばちの公式サイトを構成するリポジトリです。

## アーキテクチャ構成

- **フロントエンド**: React + Vite
- **デプロイ・ホスティング**: Cloudflare Pages
- **CMS (コンテンツ管理)**: Sanity Studio (v3)
- **データベース / 認証**: Supabase
- **スタイリング**: Vanilla CSS

## ディレクトリ構成

- `/src`: フロントエンド（React）のソースコード
- `/sanity-studio`: Sanity Studio の設定・定義一式
- `/functions`: Cloudflare Pages Functions (サーバーサイドロジック)
- `/supabase`: Supabase の設定・マイグレーション関連

## ローカル開発

### 1. フロントエンドの起動

以下のコマンドを実行することで、Cloudflare Pages の開発サーバ（Functions）と Vite の開発サーバ（HMR）が同時に起動し、リバースプロキシ経由で開発環境にアクセスできます。

```bash
npm run dev:proxy
```

### 2. Sanity Studio の起動

CMS の管理画面をローカルで起動します。

```bash
cd sanity-studio
npm run dev
```

- ブラウザで `http://localhost:3333` にアクセスしてください。
- **注意**: ローカル実行時は自動的に `staging` データセットに向くように設定されています。本番データに影響を与えずにコンテンツの編集や検証が可能です。

### 3. Sanity Studio のデプロイ

スキーマ変更や設定変更後に内容を本番の管理画面へ反映するために、以下のコマンドを実行します。

```bash
cd sanity-studio
npx sanity deploy
```

デプロイ完了後、`https://hatarakibachi.sanity.studio/` にて、本番の CMS が更新されていることを確認できます。

## GitHub Actions の Deploy（初回確認期間）

- main への push で CI が成功すると、production のマイグレーション履歴照会で終了します。staging の CI からこの Deploy は起動しません。旧 run の再試行を並走させないでください。
- 初回の本番履歴確認では Run workflow の実行ブランチを `main`、environment を `production`、ref を検証対象の main の完全な SHA、mode を `history` に固定してください。実行ブランチを staging にすると別の定義で実配備に進む可能性があります。
- 手動の既定は staging・`history` です。ref が空なら対象環境のブランチを使います。`history` は dry-run・適用・Studio・GraphQL を実行しません。
- 各環境で対象プロジェクトの Session Pooler（5432、DB 名 postgres、クエリ指定なし、特殊文字はパーセントエンコード）を使います。照会後はローカルとリモートの履歴差分を確認してください。
- 承認済みの通常配備に限り、確認した SHA を指定して手動で `deploy` を選択します。履歴照会、dry-run、適用、再照会の成功後に Studio を配備します。GraphQL は既存の設定または手動指定に従います。
- 自動の通常配備は停止中です。復帰は別変更で main の push・CI 成功時に限り通常配備を許可し、手動の既定と staging の除外を再検証してください。復帰変更のマージ自体が配備の契機になります。

## 主要なコマンド

- `npm run dev:proxy`: フロントエンド開発サーバ + Cloudflare Proxy の起動（推奨）
- `npm run build`: プロダクションビルドの作成（Cloudflare Pages 用）
- `npm run lint`: ESLint による静的解析（`src/` 配下）
- `npm run sb:*`: Supabase 関連の操作（詳細は `package.json` 参照）
- `npx sanity deploy`: Sanity Studio のデプロイ（`sanity-studio/` 配下で実行）

## ロゴ生成について

`src/assets/gen-logo.mjs` を通じてロゴ画像が自動生成されます。`npm run dev` や `npm run build` の実行前に自動的に動作するよう設定されています。
