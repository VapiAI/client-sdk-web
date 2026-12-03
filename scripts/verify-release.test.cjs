const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, chmodSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { routeRelease } = require('./verify-release.cjs');

test('stable maintenance releases use only the legacy tag', () => {
  assert.deepEqual(routeRelease('2.3.11', false), { branch: '2.3', distTag: 'legacy-2.3' });
  for (const version of ['2.3.11-alpha.1', '2.3.11-beta.1', '2.3.11-rc.1', '2.3.11+build', '2.3.011']) {
    assert.throws(() => routeRelease(version, false), /must be stable/);
    assert.throws(() => routeRelease(version, true), /must be stable/);
  }
  assert.throws(() => routeRelease('2.3.11', true), /must be stable/);
});

test('main release routing is preserved', () => {
  for (const [version, prerelease, distTag] of [
    ['2.6.1', false, 'latest'], ['2.6.2-alpha.1', true, 'alpha'],
    ['2.6.2-beta.1', true, 'beta'], ['2.6.2-rc.1', true, 'next'],
  ]) assert.deepEqual(routeRelease(version, prerelease), { branch: 'main', distTag });
});

function fixture(options, run) {
  const directory = mkdtempSync(path.join(tmpdir(), 'sdk-release-test-'));
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    git('init', '--initial-branch=fixture');
    git('config', 'user.name', 'Release Test');
    git('config', 'user.email', 'release-test@example.invalid');
    const version = options.version || '2.3.11';
    const branch = version.startsWith('2.3.') ? '2.3' : 'main';
    function packageFiles(currentVersion) {
      writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ version: currentVersion }));
      writeFileSync(path.join(directory, 'package-lock.json'), JSON.stringify({ version: currentVersion, packages: { '': { version: currentVersion } } }));
    }
    packageFiles('2.3.10');
    git('add', '.'); git('commit', '-m', 'Base');
    const base = git('rev-parse', 'HEAD');
    packageFiles(version);
    git('add', '.'); git('commit', '-m', 'Version bump');
    const bump = git('rev-parse', 'HEAD');
    writeFileSync(path.join(directory, 'README.md'), 'Post-bump documentation');
    git('add', '.'); git('commit', '-m', 'Documentation');
    const tagged = git('rev-parse', 'HEAD');
    git('tag', `v${version}`);
    git('update-ref', `refs/remotes/origin/${branch}`, options.offBranch ? base : tagged);
    // A tag present only on the wrong branch must not qualify.
    git('update-ref', `refs/remotes/origin/${branch === 'main' ? '2.3' : 'main'}`, tagged);
    if (options.lockMismatch) {
      writeFileSync(path.join(directory, 'package-lock.json'), JSON.stringify({ version, packages: { '': { version: '2.3.10' } } }));
    }
    const mockBin = path.join(directory, 'bin');
    mkdirSync(mockBin);
    const mock = path.join(mockBin, 'gh');
    writeFileSync(mock, `#!${process.execPath}\nconst args = process.argv.slice(2);\nconst endpoint = args.find(arg => arg.startsWith('repos/'));\nif (endpoint.endsWith('/branches/2.3')) {\n  ${options.apiFailure ? 'process.exit(1);' : `console.log(JSON.stringify({ name: '2.3', protected: ${options.unprotected ? 'false' : 'true'} }));`}\n} else if (endpoint.includes('/commits/')) {\n  if (!endpoint.includes('${bump}')) process.exit(2);\n  console.log(JSON.stringify([{ number: 42, merged_at: ${options.unmerged ? 'null' : "'2026-11-24T00:00:00Z'"}, base: { ref: '${options.wrongPrBase ? (branch === 'main' ? '2.3' : 'main') : branch}', sha: '${options.sameVersionBase ? bump : base}' } }]));\n} else if (endpoint.includes('/pulls/42/files')) {\n  console.log('package.json${options.missingLock ? '' : '\\npackage-lock.json'}');\n} else { process.exit(3); }\n`);
    chmodSync(mock, 0o755);
    const output = path.join(directory, 'output');
    const result = spawnSync(process.execPath, [path.join(__dirname, 'verify-release.cjs')], {
      cwd: directory, encoding: 'utf8',
      env: { ...process.env, PATH: `${mockBin}${path.delimiter}${process.env.PATH}`, GITHUB_REPOSITORY: 'VapiAI/web', RELEASE_TAG: options.tag || `v${version}`, IS_PRERELEASE: String(options.prerelease || false), GITHUB_OUTPUT: output },
    });
    run(result, () => readFileSync(output, 'utf8'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

for (const [version, prerelease, distTag] of [
  ['2.3.11', false, 'legacy-2.3'], ['2.6.1', false, 'latest'], ['2.6.2-beta.1', true, 'beta'],
]) {
  test(`verifies real tag ancestry and merged bump PR for ${version}`, () => {
    fixture({ version, prerelease }, (result, output) => {
      assert.equal(result.status, 0, result.stderr);
      assert.equal(output(), `version=${version}\ndist_tag=${distTag}\n`);
    });
  });
}

for (const [name, options, error] of [
  ['wrong tag', { tag: 'v2.3.12' }, /tag must match/],
  ['lock root mismatch', { lockMismatch: true }, /lock.json versions must match/],
  ['unprotected branch', { unprotected: true }, /must exist and be protected/],
  ['protection API failure', { apiFailure: true }, /Command failed/],
  ['tag only on main', { offBranch: true }, /commit on 2.3/],
  ['maintenance tag only on main with prerelease version', { version: '2.3.11-beta.1', prerelease: true }, /must be stable/],
  ['PR merged into wrong branch', { wrongPrBase: true }, /PR merged into 2.3/],
  ['unmerged PR', { unmerged: true }, /PR merged into 2.3/],
  ['missing lock in PR', { missingLock: true }, /must update package.json and package-lock.json/],
  ['same version at PR base', { sameVersionBase: true }, /did not change the package version/],
  ['main tag only on maintenance branch', { version: '2.6.1', offBranch: true }, /commit on main/],
]) {
  test(`rejects ${name}`, () => fixture(options, result => {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, error);
  }));
}
