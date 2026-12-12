# Video Review preview and release

[Preview](https://preview-video.techies.tools/) shows the first eight characters of its Git commit above the title. Hover for the full ID. On a phone, note the eight characters. Before sign-off, the lead runs `git rev-parse --verify "SHORT^{commit}"` with that short ID and records the full result. Stop if the ID is ambiguous. The preview has its own browser storage and its own ReviewSession objects on `video-review-preview`. Keep the live machine key off it. Anyone with the link can open the page. Search engines get `X-Robots-Tag: noindex`.

## Update preview

The checks workflow runs the tests on each push to `dev`. Only a passing push can deploy. The preview job checks out that same commit, checks that it is still current and runs Wrangler with `--env preview`. It then fetches the page and checks the full commit, visible label and search header. A failed page check means the update may already be serving. Inspect the preview before retrying.

If GitHub reports missing secrets, add the named values under repository Settings, Secrets and variables, Actions. Use a dedicated Cloudflare API token for the account and its account ID. Rerun the failed job on the current push. For a manual preview update from a clean, tested checkout of that push, run:

```sh
(
set -e
sha=$(git rev-parse HEAD)
npx wrangler@4.173.1 deploy --env preview --message "$sha"
node scripts/preview.mjs check "$sha"
)
```

## Release by hand, only after the owner's explicit go

1. Set `tried` to the full 40-character ID recorded at sign-off. Fetch origin. Cut the release from `origin/dev` only if it still equals `tried`. Run `scripts/agents/kit pr --release --base main`. If dev moved, stop and get the new preview tried and approved.
2. In a clean checkout of the merged `origin/main`, run the commands below. The release merge must have exactly the approved files. Record the current live **version ID** from the status command before deploying. Check that the old version can still use the stored data if a migration is planned.
3. Deploy from a clean archive of the approved commit. Open the live page, check the library and record the new Worker version ID alongside the commit.

```sh
(
set -euo pipefail
scripts/agents/kit release-check
test "$(git rev-parse "$tried^{commit}")" = "$tried"
git diff --exit-code "$tried" HEAD
npx wrangler@4.173.1 deployments status --env "" --name video-review
release=$(mktemp -d)
git archive "$tried" | tar -x -C "$release"
(cd "$release" && npx wrangler@4.173.1 deploy --env "" --name video-review --message "$tried")
)
```

## Restore a version

For live, after approval, set `previous` to the saved **Worker version ID**, then run `npx wrangler@4.173.1 rollback "$previous" --env "" --name video-review`. Check deployment status and reload the page. A [rollback](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) switches code and assets. It leaves stored data in place.

Practise on preview only. Use `npx wrangler@4.173.1 deployments list --env preview` to find the previous and newest version IDs and their Git IDs. Run `npx wrangler@4.173.1 rollback "$previous" --env preview`, then `node scripts/preview.mjs check "$previous_sha"`. Switch back with `npx wrangler@4.173.1 rollback "$newest" --env preview` and check the newest Git ID the same way.
