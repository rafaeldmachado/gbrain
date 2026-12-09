# GBrain on Kelp Coolify

Use the GBrain fork as the application source, with `/deploy/kelp` as the
base directory and `/compose.coolify.yml` as the Compose location. Route the
canonical HTTPS hostname to the `web` service on port 8080. Keep PostgreSQL,
MCP and autopilot on the application network.

Supply `GBRAIN_PUBLIC_URL`, `GBRAIN_CF_ACCESS_ISSUER`,
`GBRAIN_CF_ACCESS_AUD`, `GBRAIN_CF_OWNER_EMAIL`,
`GBRAIN_ADMIN_BOOTSTRAP_TOKEN`, `GBRAIN_PG_PASSWORD` and
`AI_GATEWAY_API_KEY` as runtime variables in Coolify. Preserve the canonical
URL and existing Cloudflare Access policy. Keep runtime credentials in
Coolify and preserve the existing checkout settings and provider keys.

Restore the PostgreSQL, configuration and Markdown data before deploying.
The Compose profile requires the existing `coolify-gbrain-pgdata`,
`coolify-gbrain-config` and `coolify-gbrain-brain` volumes. Create the
external backup volume once on the deployment host.

```sh
docker volume create coolify-gbrain-upgrade-backups
```

Set Coolify to `master` at `HEAD` and configure a signed GitHub push webhook.
Watch `deploy/kelp/**` to deploy changes to this profile and its build inputs.
The image builds the pinned GBrain release and runs the owner login and
Markdown explorer tests.

Coolify stops the previous Compose services before starting the candidate.
The one-shot schema service checks the restored state and runs pending
schema migrations before MCP and autopilot start. On a schema change, it
verifies a PostgreSQL dump and configuration and Markdown archives, then
stores them in `coolify-gbrain-upgrade-backups` before applying the schema.
Failed migrations block startup and leave the backup available. If restoring
after the candidate accepted writes, stop the writers and reconcile those
writes before restoring the database and both file archives.

Run the public smoke check with a protected file containing the existing
Access client credentials, owner bootstrap token and MCP token.

```sh
python3 deploy/kelp/smoke.py --url https://gbrain.example.com \
  --env-file /path/to/protected/runtime.env --access
```
