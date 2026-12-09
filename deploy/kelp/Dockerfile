ARG PG_IMAGE=pgvector/pgvector:pg16@sha256:7d400e340efb42f4d8c9c12c6427adb253f726881a9985d2a471bf0eed824dff
ARG BUN_IMAGE=oven/bun:1.4.4@sha256:1d22548f177f4ff38e0c15baa3c2c46c6c2060ba2d1bc573bb4720b407548f1d

FROM ${BUN_IMAGE} AS gbrain-source
ARG GBRAIN_SOURCE_REVISION
ADD https://codeload.github.com/rafaeldmachado/gbrain/tar.gz/${GBRAIN_SOURCE_REVISION} /tmp/source.tgz
RUN mkdir /upstream && tar -xzf /tmp/source.tgz --strip-components=1 -C /upstream

FROM ${PG_IMAGE} AS pg-tools

FROM ${BUN_IMAGE} AS runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=gbrain-source /upstream/ ./
COPY compatibility.patch /tmp/compatibility.patch
COPY cloudflare-owner.ts src/commands/serve-http-cloudflare-owner.ts
COPY explorer/server.ts src/commands/serve-http-explorer.ts
COPY explorer/types.ts src/commands/explorer-types.ts
COPY explorer/ui/ admin/src/explorer/
COPY explorer/types.ts admin/src/explorer/types.ts
# Keep the deployment's existing provider IDs and disabled maintenance phases.
# A changed upstream context must fail the build instead of dropping the patch.
RUN git apply --check /tmp/compatibility.patch \
    && git apply /tmp/compatibility.patch \
    && bun install --frozen-lockfile --ignore-scripts
COPY test_compatibility.ts test/kelp-compatibility.test.ts
COPY test_cloudflare_owner.ts test/kelp-cloudflare-owner.test.ts
COPY explorer/test_server.ts test/kelp-explorer-api.test.ts
COPY explorer/test_model.ts test/kelp-explorer-model.test.ts
RUN cd admin && bun install --frozen-lockfile --ignore-scripts && cd .. \
    && bun test --timeout 120000 test/kelp-compatibility.test.ts test/kelp-cloudflare-owner.test.ts \
      test/serve-http-admin-route-guard.test.ts test/admin-auth-limits.test.ts test/oauth-owner-consent.test.ts \
      test/kelp-explorer-api.test.ts test/kelp-explorer-model.test.ts admin/src/explorer/editor.test.ts \
    && bun node_modules/typescript/bin/tsc --noEmit --project admin/tsconfig.json \
    && bun scripts/native/verify.ts \
    && bun run build:admin \
    && LLMS_REPO_BASE=https://raw.githubusercontent.com/rafaeldmachado/gbrain/master bun run build:llms

RUN printf '#!/bin/sh\nexec bun run /app/src/cli.ts "$@"\n' > /usr/local/bin/gbrain \
    && chmod +x /usr/local/bin/gbrain
ENV GBRAIN_PG_NOTICES=0
ENTRYPOINT ["gbrain"]

FROM runtime AS schema-upgrade
RUN apt-get update \
    && apt-get install -y --no-install-recommends libpq5 gzip \
    && rm -rf /var/lib/apt/lists/*
COPY --from=pg-tools /usr/lib/postgresql/16/bin/pg_dump /usr/lib/postgresql/16/bin/pg_restore /usr/local/bin/
RUN pg_dump --version && pg_restore --version
COPY schema-upgrade.ts ./schema-upgrade.ts
