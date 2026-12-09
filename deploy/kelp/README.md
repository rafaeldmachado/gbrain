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
The Compose profile requires existing `coolify-gbrain-pgdata`,
`coolify-gbrain-config` and `coolify-gbrain-brain` volumes. The state check
verifies the schema and the canonical checkout before MCP starts. Back up
all three volumes together before a schema upgrade. The image builds the
pinned GBrain release with the Kelp owner login and Markdown explorer and
runs their tests during the build.

GBrain v0.60.826.0 requires schema 349. For an existing brain, stop MCP and
autopilot, capture a consistent backup, and use the candidate image to run
`gbrain init --migrate-only --non-interactive --json` with the existing
database connection. Confirm schema 349 before starting the candidate. If
rolling back after migration, restore the database, configuration and
Markdown checkout together before starting the previous image.

Run the public smoke check with a protected file containing the existing
Access client credentials, owner bootstrap token and MCP token.

```sh
python3 deploy/kelp/smoke.py --url https://gbrain.example.com \
  --env-file /path/to/protected/runtime.env --access
```
