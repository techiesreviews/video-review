#!/usr/bin/env bash
# Publishes the checked-out commit to the preview, then checks the page. Cloudflare Workers Builds runs this
# after the tests pass on a push to dev (docs/preview.md). It leaves the preview alone when dev has moved on.
set -euo pipefail
cd "$(dirname -- "${BASH_SOURCE[0]}")/.."
sha=$(git rev-parse HEAD)
tip=$(git ls-remote --exit-code https://github.com/techiesreviews/video-review.git refs/heads/dev | cut -f1)
if [[ "$tip" != "$sha" ]]; then
  echo "Preview unchanged. $sha is not the newest commit on dev."
  exit 0
fi
npx --yes wrangler@4.173.1 deploy --env preview --message "$sha"
node scripts/preview.mjs check "$sha"
