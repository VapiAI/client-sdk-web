const { execFileSync } = require('node:child_process');
const { appendFileSync, readFileSync } = require('node:fs');

function routeRelease(version, prerelease) {
  if (/^2\.3\./.test(version)) {
    if (!/^2\.3\.(0|[1-9]\d*)$/.test(version) || prerelease) {
      throw new Error('2.3 maintenance releases must be stable 2.3.x versions.');
    }
    return { branch: '2.3', distTag: 'legacy-2.3' };
  }
  let distTag = 'latest';
  if (prerelease) {
    distTag = version.includes('alpha') ? 'alpha' : version.includes('beta') ? 'beta' : 'next';
  }
  return { branch: 'main', distTag };
}

function verifyRelease() {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const api = (endpoint, ...args) => execFileSync('gh', [
    'api', '-H', 'Accept: application/vnd.github+json', endpoint, ...args,
  ], { encoding: 'utf8' }).trim();
  const version = JSON.parse(readFileSync('package.json')).version;
  const lock = JSON.parse(readFileSync('package-lock.json'));
  const tag = process.env.RELEASE_TAG;
  if (tag !== `v${version}`) throw new Error('Release tag must match package.json version.');
  if (lock.version !== version || lock.packages[''].version !== version) {
    throw new Error('package-lock.json versions must match package.json.');
  }
  const { branch, distTag } = routeRelease(version, process.env.IS_PRERELEASE === 'true');
  const repository = process.env.GITHUB_REPOSITORY;
  if (branch === '2.3') {
    // Detailed ruleset configuration is an administrative prerequisite, as on main.
    const maintenance = JSON.parse(api(`repos/${repository}/branches/2.3`));
    if (maintenance.name !== '2.3' || maintenance.protected !== true) {
      throw new Error('The 2.3 maintenance branch must exist and be protected.');
    }
  }
  const tagCommit = git('rev-list', '-n', '1', tag);
  try {
    git('merge-base', '--is-ancestor', tagCommit, `origin/${branch}`);
  } catch {
    throw new Error(`Release tag must point to a commit on ${branch}.`);
  }
  let bumpCommit;
  for (const candidate of git('log', '--first-parent', '--format=%H', tagCommit, '--', 'package.json').split('\n')) {
    let parent;
    try {
      parent = git('rev-parse', `${candidate}^1`);
    } catch {
      continue;
    }
    const candidateVersion = JSON.parse(git('show', `${candidate}:package.json`)).version;
    const parentVersion = JSON.parse(git('show', `${parent}:package.json`)).version;
    if (candidateVersion !== parentVersion) {
      if (candidateVersion !== version) throw new Error('Version bump does not match package version.');
      bumpCommit = candidate;
      break;
    }
  }
  if (!bumpCommit) throw new Error(`No package version bump on ${branch}.`);
  const pulls = JSON.parse(api(`repos/${repository}/commits/${bumpCommit}/pulls`));
  const releasePr = pulls.filter(pr => pr.merged_at && pr.base.ref === branch)
    .sort((a, b) => a.merged_at.localeCompare(b.merged_at)).pop();
  if (!releasePr) throw new Error(`Version bump must belong to a PR merged into ${branch}.`);
  const files = api(`repos/${repository}/pulls/${releasePr.number}/files?per_page=100`, '--paginate', '--jq', '.[].filename').split('\n');
  if (!files.includes('package.json') || !files.includes('package-lock.json')) {
    throw new Error('Merged version-bump PR must update package.json and package-lock.json.');
  }
  const previousVersion = JSON.parse(git('show', `${releasePr.base.sha}:package.json`)).version;
  if (previousVersion === version) throw new Error('Merged PR did not change the package version.');
  console.log(`Verified ${previousVersion} -> ${version} from PR #${releasePr.number} into ${branch}.`);
  appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\ndist_tag=${distTag}\n`);
}

module.exports = { routeRelease };
if (require.main === module) {
  try {
    verifyRelease();
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  }
}
