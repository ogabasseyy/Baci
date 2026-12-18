#!/bin/sh
set -eu

if [ "${BUILDER_PRIVATE_PILOT:-}" != 1 ] ||
   [ "${NEXT_PUBLIC_ROOT_DOMAIN:-}" != builder-mcp.usebaci.com ]; then
  echo "The private builder Next build requires the dedicated pilot host and flag." >&2
  exit 1
fi

cd "$(dirname "$0")/../.."
export NODE_ENV=production
export BACI_STOREFRONT_BUILD_READS=offline
export NEXT_TELEMETRY_DISABLED=1
export COPILOTKIT_TELEMETRY_DISABLED=true

pnpm exec next typegen
node tools/prepare-typed-navigation.mjs --output .typed-navigation/link.d.ts

# Only private mobile draft, owner preview, sign-in and session routes are exposed by the pilot.
routes='src/app/(auth)/login/page.tsx,src/app/auth/callback/route.ts,src/app/builder/experience/preview/page.tsx,src/app/api/csrf/route.ts,src/app/api/builder-experience/preview/route.ts,src/app/api/builder/mobile-draft/route.ts'
exec pnpm exec next build --debug-build-paths "$routes"
