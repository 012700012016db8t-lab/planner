# Planner 最小構成

このフォルダの中身を、GitHubリポジトリの直下へ置いてください。既存の `image/` と `user/` はそのまま使用します。

```text
index.html
sw.js
planner-config.js
send-notifications.mjs
firestore.rules
.github/workflows/send-notifications.yml
```

## 通知設定

1. `planner-config.js` の空欄に Firebase Console の Web Push 公開鍵を貼り付けます。
2. Firebase Console のサービスアカウント秘密鍵 JSON を GitHub の `Settings → Secrets and variables → Actions` に登録します。
3. Secret名は `FIREBASE_SERVICE_ACCOUNT_JSON` にしてください。
4. `firestore.rules` を Firebase に反映します。
5. GitHub Actions の `Send Planner notifications` を有効にします。

Firebase Spark のまま使えます。Cloud Functionsは使いません。SparkではFirestoreの変更を即時に外部へ通知できないため、GitHub Actionsが5分ごとに確認します。通知は通常5分以内ですが、GitHub Actionsの実行遅延により遅れる場合があります。

`image/logo.png`、`user/users.csv`、`sw.js`は同じ `/planner/` 配下で公開してください。各端末でPlannerへログイン後、ヘッダーの「通知を有効化」を一度タップします。
