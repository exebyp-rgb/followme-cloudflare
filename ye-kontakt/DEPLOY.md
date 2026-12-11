# Розгортання

- Акаунт Cloudflare: `bbd81986a67798471101700d5f4e5c2e` (Exebyp@gmail.com's Account)
- Воркер: https://ye-kontakt.exebyp.workers.dev (cron 01:17 UTC щодня)
- D1: `ye_kontakt` (`0c7363fc-e1f1-4e97-ad48-55ee6f3c3d14`, EEUR)
- Черги: `ye-kontakt-discover`, `ye-kontakt-scan`, `ye-kontakt-dlq`
- Оператор: ФОП Стукалов Віктор, hello@byp.me (vars у wrangler.toml)
- Секрет `ADMIN_TOKEN` — у Cloudflare; локальна копія в `.dev.vars` (не в git)

```bash
export CLOUDFLARE_ACCOUNT_ID=bbd81986a67798471101700d5f4e5c2e
npx wrangler deploy
npx wrangler d1 migrations apply ye_kontakt --remote
```

Адмінка: `GET /admin/niches`, `GET /admin/errors`, `POST /admin/scan {"niches":[],"cities":[],"sources":["osm"]}`
з заголовком `Authorization: Bearer <ADMIN_TOKEN>`.
