# Release Process

Releases are reviewed version-bump PRs followed by GitHub Releases. GitHub Actions verifies the tagged commit and merged PR, then builds, tests, and packs without publishing credentials. A separate job publishes only that artifact through npm trusted publishing (OIDC); it does not check out or execute repository code.

## Administrative prerequisites

Before opening the first maintenance PR, create branch `2.3` at **exactly `v2.3.10`** (`157c5c2`), then extend the repository's active branch ruleset to cover `refs/heads/2.3` with the same protections as `main`: require a PR and at least one approving review, no bypass actors (including administrators), block force pushes and deletion, and require the `compile` CI check. Confirm those settings before merging. The release verifier checks that the branch is protected; the detailed ruleset settings remain an administrative prerequisite, as for `main`.

Configure npm's trusted publisher for `@vapi-ai/web` to use repository `VapiAI/client-sdk-web` and workflow `release.yml` (no environment unless the workflow is also configured to use it). Keep the package's repository URL aligned with this repository. Set `PRODUCTION_RELEASE_OBSERVABILITY_SLACK_WEBHOOK` for release-result notifications. Do not add an npm token or use a manual publishing fallback.

## Maintenance releases: 2.3.x

1. Open the candidate PR against protected **`2.3`**, based on `v2.3.10`. Include the hardened `release.yml`, release-policy scripts and CI changes in the candidate lineage; the old `v2.3.10` workflow publishes with a token and must never be used to release this candidate. Preserve the reviewed 2.3 API and dependency versions; do not run the dependency-update/API-generation workflow for this line.
2. Update both `package.json` and `package-lock.json`, including the lockfile root package version. Review, obtain approval, pass CI, and merge the PR into `2.3`.
3. Create tag `v2.3.11` (or the next stable `2.3.x`) at the reviewed merged commit. Create the GitHub Release with **`make_latest: false`**, **`prerelease: false`**, and `target_commitish: "2.3"`. For example, the GitHub Releases REST API request body includes:

   ```json
   {
     "tag_name": "v2.3.11",
     "target_commitish": "2.3",
     "name": "v2.3.11",
     "body": "Reviewed maintenance changes.",
     "prerelease": false,
     "make_latest": "false"
   }
   ```

   Target the merged commit explicitly when creating the tag. Never mark this maintenance release as GitHub's latest release.
4. Wait for the Release workflow to succeed. Only stable `2.3.x` versions are accepted; maintenance prereleases and build suffixes fail verification. The tag must be on `2.3`, and the version bump must belong to a PR merged into `2.3` that changed both version files. Publication always uses npm dist-tag **`legacy-2.3`**. The publish job snapshots npm `latest` before and after and fails if it changed; it never changes or restores `latest`.
5. Verify the published package version, tarball integrity, provenance, `legacy-2.3` mapping, and unchanged `latest`. **Publish and verify the SDK before updating Vapi's exact dependency pin.** Do not merge a Vapi pin to an unpublished version.

GitHub's latest-release setting and npm's `latest` dist-tag are independent; both must remain on the current main release. See the [GitHub Releases API](https://docs.github.com/en/rest/releases/releases#create-a-release) and [npm trusted-publisher setup](https://docs.npmjs.com/trusted-publishers/).

## Main releases

Use the Update Dependencies and API workflow to prepare a version-bump PR into protected `main`, or prepare the version files in a reviewed PR. Merge it, then create a matching GitHub Release. The release tag must be on `main`, and its version bump must belong to a PR merged into `main` that changed both version files. Stable releases use npm `latest`; GitHub prereleases use `alpha`, `beta`, or `next` according to the version, as before. Versions in the `2.3` maintenance line cannot use this route.

## Verification and failures

CI runs for PRs and pushes to `main` and `2.3`, including release-policy tests, SDK build/tests, and the example build. Maintenance CI builds the committed API rather than regenerating it from today's schema. Release verification separately runs `npm ci`, policy tests, SDK build/tests, and `npm pack`; the OIDC job downloads and publishes only the resulting tarball, with pinned Actions, limited permissions, and release concurrency control.

Run locally:

```sh
node --test scripts/verify-release.test.cjs
npm run build
npm test -- --runInBand
```

If verification or OIDC publishing fails, fix the PR, ruleset, release metadata, or trusted-publisher configuration and retry through Actions. If publication succeeded but a later check failed, inspect npm before retrying; published versions cannot be overwritten. Ship corrections as a new reviewed patch. Do not delete, unpublish, repoint dist-tags, or switch to a token/manual publish as a fallback.
