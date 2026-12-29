import { defineCloudflareConfig } from '@opennextjs/cloudflare';
import staticAssetsIncrementalCache from '@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache';

// Existing production pages are generated at build time with revalidate=false.
// Store those build results in Workers Static Assets; this store is read-only.
// Do not add ISR/Tag Cache/Queue bindings without changing and validating the
// route contract first. The existing post JSON R2 bucket is a separate service.
const config = defineCloudflareConfig({
  incrementalCache: staticAssetsIncrementalCache,
});

// A clean local Bun install has only the CI pnpm lockfile. Letting OpenNext
// infer the runner would make pnpm reinstall over the active Bun binaries.
if (process.env.npm_config_user_agent?.startsWith('bun/')) {
  config.buildCommand = 'bun run build';
}

export default config;
