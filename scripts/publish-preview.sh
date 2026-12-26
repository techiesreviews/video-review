#!/usr/bin/env bash
# Publishes the checked-out commit to the preview, then checks the page. Cloudflare Workers Builds runs this
# after the tests pass on a push to dev (docs/preview.md). It leaves the preview alone when dev has moved on.
set -euo pipefail
cd "$(dirname -- "${BASH_SOURCE[0]}")/.."
sha=$(git rev-parse HEAD)
wrangler=(npx --yes wrangler@4.173.1)
newest() { git ls-remote --exit-code https://github.com/techiesreviews/video-review.git refs/heads/dev | cut -f1; }

# Download Wrangler first, so little time passes between the check and the publish.
"${wrangler[@]}" --version
tip=$(newest)
if [[ "$tip" != "$sha" ]]; then
  echo "Preview unchanged. $sha is not the newest commit on dev."
  exit 0
fi
"${wrangler[@]}" deploy --env preview --message "$sha"
node scripts/preview.mjs check "$sha"
tip=$(newest)
if [[ "$tip" != "$sha" ]]; then
  echo "WARNING: dev moved to $tip during this publish. Check that its own build publishes after this one."
fi
