# ops

## Auto-deploy on push to main, once CI is green

Dokploy on the mini PC answers only on the LAN, so GitHub cannot reach its
webhook. Instead a small container on the host polls the branch and, when it
moves, waits for the CI run of that commit: green deploys, red does not (it is
asked about again every 15 minutes, so re-running CI is enough to release it).

Install once, on the mini PC:

```bash
mkdir -p ~/finance-autodeploy && cd ~/finance-autodeploy
# copy ops/autodeploy.sh and ops/docker-compose.autodeploy.yml here
cat > .env <<'ENV'
DOKPLOY_URL=http://172.17.0.1:3000
DOKPLOY_API_KEY=<a Dokploy API key>
COMPOSE_ID=<the compose service id>
ENV
chmod 600 .env
docker compose -f docker-compose.autodeploy.yml up -d
```

Then every green push to `main` is deployed within a minute of CI finishing.
Check on it with:

```bash
docker logs -f finance-autodeploy-autodeploy-1
```

After changing `autodeploy.sh`, copy it to the host again and restart the
container: the file is mounted, not built.

Notes:

- The API key lives only in `~/finance-autodeploy/.env` on the host, never in
  the repo.
- The last deployed commit is kept in a docker volume, so a restart does not
  re-trigger a deploy for a commit already shipped.
- `restart: unless-stopped` brings the watcher back after a reboot or a power
  cut, like the app itself.
- To deploy by hand anyway: `POST /api/compose.deploy` with `{"composeId": …}`
  and the `x-api-key` header, or the Deploy button in the Dokploy UI.
