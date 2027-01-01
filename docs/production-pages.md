# 本番Pagesの設定同期と公開手順

本番は既存の Cloudflare Pages（git-hatarakibachi、production branch は main）を維持する。公開者は GitHub Actions の Production Pages に一本化する。Cloudflare 側の本番 Git 自動公開は停止したままにする。Preview は同期対象外。staging は別の Worker に配備する。

## 変更時に最初に確認する箇所

- [CI](../.github/workflows/ci.yml) が push と PR を検証する。PR から本番には書き込まない。
- [Deploy](../.github/workflows/deploy.yml) は main push の CI 成功時に対象 SHA で DB 履歴照会 → dry-run → 適用 → 再照会 → Studio → Production Pages の順に進む。staging push は CI 内の workflow_call で DB → Worker と Studio。main の workflow_run は staging を受け付けない。
- 手動 Deploy の既定 history は履歴照会まで。明示 deploy も本番 Pages を呼ばない。手動の Pages 公開は下記の専用ワークフローを使う。
- [Production Pages](../.github/workflows/production-pages.yml) は production Environment 保護下で同一 SHA をビルドし、最新 main を再確認 → [同期スクリプト](../scripts/sync-production-pages.mjs) → Wrangler Pages 公開 → [smoke](../scripts/smoke.mjs) の順に進む。先行ステップの失敗時は後続を実行しない。

## 正本と同期先

表中の Variable と Secret は特記以外 GitHub Environment の production。名前のみを管理し、値やAPI応答を文書・ログ・成果物へ転記しない。GitHub から Pages の deployment_configs.production.env_vars への一方向同期で、逆同期しない。

| 正本 | Pages Functions の名前 | 型 |
| --- | --- | --- |
| Variable VITE_SUPABASE_URL | SUPABASE_URL | plain_text |
| Variable VITE_SUPABASE_ANON_KEY | SUPABASE_ANON_KEY | plain_text |
| Variable IMG_ORIGIN | IMG_ORIGIN | plain_text |
| コード固定 production | SANITY_DATASET | plain_text |
| コード固定 production | SQUARE_ENVIRONMENT | plain_text |
| Secret SANITY_PREVIEW_READ_TOKEN | SANITY_PREVIEW_READ_TOKEN | secret_text |
| Repository Secret IMG_KEY（staging 共通） | IMG_KEY | secret_text |
| Secret SUPABASE_SERVICE_ROLE_KEY | SUPABASE_SERVICE_ROLE_KEY | secret_text |
| Secret SQUARE_ACCESS_TOKEN | SQUARE_ACCESS_TOKEN | secret_text |
| Secret SQUARE_WEBHOOK_SIGNATURE_KEY | SQUARE_WEBHOOK_SIGNATURE_KEY | secret_text |

- 公開ビルドは VITE_SUPABASE_URL、VITE_SUPABASE_ANON_KEY、VITE_SANITY_DATASET（production 固定）、VITE_PUBLIC_SITE_URL（Variable PUBLIC_BASE_URL、本番公開サイト）を使う。VITE_ は公開情報に限る。Variable SUPABASE_PROJECT_REF と URL の対象を照合する。staging は同環境のプロジェクト参照から URL を生成する。
- 配備専用の Secret CLOUDFLARE_ACCOUNT_ID と CLOUDFLARE_API_TOKEN（対象アカウントの Pages 編集権限）、Variable CLOUDFLARE_PAGES_PROJECT と CLOUDFLARE_PAGES_BRANCH（冒頭の固定値と照合）は同期しない。DB 接続・Studio 配備設定も対象外。
- [プロジェクト取得](https://developers.cloudflare.com/api/pages/methods/get/) で対象名、production branch、本番 Git 自動公開の停止を確認する。[PATCH](https://developers.cloudflare.com/api/pages/methods/edit/) は許可した10項目のみ指定し、削除を表す null、管理外キー、Preview、その他の設定を送らない。Pages 側で管理対象を手修正しても次の公開で上書きされる。
- 店舗・プランバリエーションは DB の member_fee_settings で管理する。GitHub や Pages には同期しない。

## 初回公開

1. マージ前に管理者が [Git 自動公開を停止](https://developers.cloudflare.com/pages/configuration/git-integration/) し、進行中の本番ビルドがないこと、production の保護、設定、DB 復旧点を確認する。既存版の配信は継続する。以後 main への push だけで Cloudflare が先に公開することはない。Variable PAGES_AUTO_PUBLISH は初回手動確認まで無効にする。
2. main の CI と自動 Deploy の DB・Studio 成功を確認する。直前の main に公開ワークフローがない初回は自動公開を保留する。Deploy 成功だけでは Pages 公開を意味しない。
3. 管理者が本番 DB の member_fee_settings（id=1）に production と本番店舗・プランバリエーションを登録・確認する。初回4本の適用だけでは行が空で、登録・Webhook が503になり得る。smoke はこの設定不足を検出しない。
4. main への追加変更を止め、Actions → Production Pages → Run workflow で main、同じ完全 SHA、成功した自動 Deploy の実行 ID（CI やジョブの ID は不可）を指定し、確認欄を有効にする。手動公開は DB を再適用しない。環境承認後、同期・公開・smoke の結果と配信 SHA を確認する。
5. 初回確認後に管理者が GitHub production Variable PAGES_AUTO_PUBLISH を after-db-setup-v1 に設定すると、次の main push の CI・DB・Studio 成功後から自動公開する。設定変更だけでは公開しない。この間は手動公開を受け付けない。Git 自動公開は再開しない。

## 停止・復旧

公開URLはビルド前に検証する。同期時は公開対象、必須入力の順に検証する。失敗した段階の全項目をまとめて通知し、Cloudflare API への送信前に停止する。値・長さ・入力不備の理由・API 応答は注釈に含めない。

| 診断コード | 管理者が確認する項目 |
| --- | --- |
| PAGES_PUBLIC_URL | PUBLIC_BASE_URL が本番サイトの URL と一致するか。末尾のスラッシュは1つまで許容する。 |
| PAGES_TARGET_PROJECT | CLOUDFLARE_PAGES_PROJECT と本番 Pages プロジェクト名 |
| PAGES_TARGET_BRANCH | CLOUDFLARE_PAGES_BRANCH と本番ブランチ名 |
| PAGES_TARGET_REF | GITHUB_REF が main ブランチの完全な ref か |
| PAGES_TARGET_ENV | DEPLOY_ENV が production か |
| PAGES_TARGET_ACCOUNT | Cloudflare 配備先アカウントの形式を管理者が手元で確認する。 |
| PAGES_TARGET_SUPABASE_URL | VITE_SUPABASE_URL の入力を確認する。 |
| PAGES_TARGET_SUPABASE_REF | SUPABASE_PROJECT_REF の入力を確認する。 |
| PAGES_TARGET_SUPABASE_MATCH | VITE_SUPABASE_URL が https://&lt;SUPABASE_PROJECT_REF&gt;.supabase.co と完全一致するか。末尾スラッシュ不可。 |
| PAGES_INPUT | 注釈の GitHub Variables または Secrets と入力名を上表と照合する。production と Repository の登録先、ワークフローへの受け渡しを確認する。CLOUDFLARE_API_TOKEN は配備専用。 |
| PAGES_PREFLIGHT | 対象プロジェクト、Git 自動公開停止、API 権限を確認する。 |
| PAGES_SYNC | 更新結果を管理画面で確認する。同期できなければ公開しない。 |

- 同期と公開は別処理。PAGES_PUBLISH や通信断では設定だけ反映された可能性がある。smoke 失敗時は公開済みの可能性もある。管理者が配信 SHA と稼働状況を確認し、必要なら承認を得て旧版へのロールバックと設定復旧を個別に行う。DB は自動で戻らない。
- 自動公開を停止するには PAGES_AUTO_PUBLISH を無効にし、進行中の実行を確認する。Git 連携へ戻す場合は先に Actions 公開を停止し、DB・設定・公開対象の整合を別途確認したうえで Git 側を再開する。Git 単独ではこの同期と DB ゲートが働かない。
- 設定追加時は上表、ワークフローの入力、同期許可リスト、[モックテスト](../scripts/sync-production-pages.test.mjs) を一緒に更新する。npm test と actionlint を実行し、必須項目欠落、対象違い、API 失敗、管理外設定の保護を架空入力で確認する。
