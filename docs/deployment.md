# Running it

One image holds the API, the web app and the background worker. It needs Postgres and a reverse proxy with HTTPS.

1. `cp .env.example .env` and fill in the database password, `SESSION_SECRET`, `ENCRYPTION_KEY` and `WEB_URL`.
2. `docker compose -f docker-compose.prod.yml up -d --build`. Database changes are applied at every start.
3. Point the reverse proxy at `127.0.0.1:3001` and pass the original host name along.
4. Make the first organization and person (the first part of the address is the organization's host name):

```bash
docker compose -f docker-compose.prod.yml exec app node --import tsx src/cli.js create-org acme "Acme Corp"
docker compose -f docker-compose.prod.yml exec app node --import tsx src/cli.js add-user acme you@example.com Admin
```

The second command prints a link to choose a password. With the `OIDC_*` settings filled in, `set-sso acme` turns on
single sign-on; people are still added one by one.

`ENCRYPTION_KEY` protects stored tokens. Keep a copy: a backup of the database is not complete without it.

## Findings from scanners

Programs work with the findings through an access token. Make one in Settings, Program Access, or on the server
(`read` sees findings, `judge` gives verdicts and changes rules, `import` takes in a register file). It is printed once:

```bash
docker compose -f docker-compose.prod.yml exec app node --import tsx src/cli.js create-token acme read,judge,import "Scanner agent"
```

Send the whole register file each time. The same file twice changes nothing:

```bash
curl -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @register.json \
  https://acme.example.com/api/v1/import/register
```

`IMPORT_REFUSE` lists targets that are never taken in. `TICKET_URL` turns ticket numbers into links. Dates and deadlines
follow the server's time zone; set `TZ` to change it. A risk accepted on a high or critical finding counts only after a
signed-in person with the Admin role has approved it. The full list of calls is in
[the API docs](../packages/docs/docs/api/findings.md).

## Development

`docker compose up` with a filled-in `.env`, or locally: `npm ci`, a Postgres, then
`npx prisma migrate dev --schema packages/api/prisma/schema.prisma` and `npm run dev`.
`npm run seed --workspace=api` fills an empty database with made-up organizations and prints their password.
`npm test` needs `DATABASE_URL` to point to a database named `test`, which it empties.
