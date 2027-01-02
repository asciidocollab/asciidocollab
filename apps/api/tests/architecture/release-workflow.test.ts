import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';

const REPO = path.resolve(__dirname, '../../../..');
const IMAGES = ['migrate', 'api', 'collab', 'git-worker', 'mcp', 'web'];
const REGISTRIES = ['ghcr.io/asciidocollab', 'docker.io/asciidocollab'];

interface Step {
  id?: string;
  name?: string;
  uses?: string;
  run?: string;
  if?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}
interface Job {
  environment?: string;
  permissions: Record<string, string>;
  needs?: string | string[];
  env?: Record<string, string>;
  steps: Step[];
}
interface Workflow {
  on: unknown;
  permissions: Record<string, string>;
  jobs: Record<'check' | 'build' | 'scan' | 'publish', Job>;
}

const workflow: Workflow = parse(readFileSync(path.join(REPO, '.github/workflows/release.yml'), 'utf8'));
const { check, build, scan, publish } = workflow.jobs;

/** The script of the step with this name. */
function script(job: Job, name: string) {
  const step = job.steps.find((candidate) => candidate.name === name);
  if (step?.run === undefined) throw new Error(`The workflow has no step "${name}" with a script.`);
  return step.run;
}

describe('the release workflow', () => {
  let work: string;

  beforeEach(() => {
    work = mkdtempSync(path.join(tmpdir(), 'release-workflow-test-'));
    mkdirSync(path.join(work, 'bin'));
  });

  afterEach(() => {
    rmSync(work, { recursive: true, force: true });
  });

  /** Puts a program in front of the real one. */
  function stub(name: string, body: string) {
    writeFileSync(path.join(work, 'bin', name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(path.join(work, 'bin', name), 0o755);
  }

  /** Runs a script as the runner does, in the folder of the test. */
  function run(body: string, environment: Record<string, string>) {
    return spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', body], {
      cwd: work,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${path.join(work, 'bin')}:${process.env.PATH}`,
        GITHUB_OUTPUT: path.join(work, 'output'),
        GITHUB_REPOSITORY: 'asciidocollab/asciidocollab',
        ...publish.env,
        ...environment,
      },
    });
  }

  it('starts by hand alone, and makes a candidate unless told otherwise', () => {
    expect(workflow.on).toEqual({
      workflow_dispatch: { inputs: { kind: expect.objectContaining({ options: ['candidate', 'release'], default: 'candidate' }) } },
    });
  });

  it('gives its secrets to the approved job alone, and that job runs nothing of the repository', () => {
    expect(JSON.stringify([check, build, scan])).not.toMatch(/secrets\.|write"/);
    expect(workflow.permissions).toEqual({});
    expect(publish.environment).toBe('release');
    expect([publish.needs].flat()).toEqual(['check', 'build', 'scan']);
    expect(publish.steps.flatMap(({ uses }) => uses ?? [])).toEqual([expect.stringMatching(/^actions\/download-artifact@/)]);
    expect(publish.steps.map(({ run: body }) => body ?? '').join('\n')).not.toMatch(/\b(node|pnpm|npx|bash|sh|docker) |scripts\//);
  });

  it('restores no cache, and runs only actions pinned to a commit', () => {
    const steps = [check, build, scan, publish].flatMap((job) => job.steps);
    const actions = steps.flatMap(({ uses }) => uses ?? []);
    for (const action of actions) expect(action).toMatch(/^[\w./-]+@[\da-f]{40}$/);
    expect(actions.filter((action) => action.startsWith('actions/cache'))).toEqual([]);
    expect(JSON.stringify(steps)).not.toMatch(/cache-from|cache-to|"cache"/);
    const node = build.steps.find(({ uses }) => uses?.startsWith('actions/setup-node@'));
    expect(node?.with).toMatchObject({ 'package-manager-cache': false });
  });

  it('builds, scans and publishes every image of the production stack', () => {
    const compose = readFileSync(path.join(REPO, 'docker/docker-compose.prod.yml'), 'utf8');
    const used = new Set([...compose.matchAll(/image: asciidocollab\/([\w-]+):latest/g)].map(([, name]) => name));
    expect([...used].toSorted()).toEqual([...IMAGES].toSorted());
    expect(publish.env).toEqual({
      GH_REPO: '${{ github.repository }}',
      IMAGES: IMAGES.join(' '),
      REGISTRIES: REGISTRIES.join(' '),
      TAG: '${{ needs.check.outputs.tag }}',
    });
    expect(script(scan, 'Scan every image')).toContain(IMAGES.join(' '));
    const packaging = readFileSync(path.join(REPO, 'scripts/release/package-images.sh'), 'utf8');
    expect(packaging).toContain(`{${IMAGES.join(',')}}`);
  });

  describe('before it builds', () => {
    const body = script(check, 'The commit is on main, and CI passed for it');

    function ask(reference: string, runs: unknown[]) {
      writeFileSync(path.join(work, 'runs.json'), JSON.stringify({ workflow_runs: runs }));
      stub(
        'gh',
        `while [ $# -gt 0 ]; do case "$1" in --jq) filter="$2"; shift ;; repos/*) url="$1" ;; esac; shift; done
         case "$url" in
           *'/ci.yml/runs?head_sha=c0ffee&branch=main&event=push') jq -r "$filter" runs.json ;;
           *) exit 1 ;;
         esac`,
      );
      return run(body, { GITHUB_REF: reference, GITHUB_SHA: 'c0ffee' });
    }

    it('accepts a commit of main that passed CI', () => {
      expect(ask('refs/heads/main', [{ status: 'completed', conclusion: 'success' }]).status).toBe(0);
    });

    it('refuses another branch, and a tag', () => {
      for (const reference of ['refs/heads/fix', 'refs/tags/main']) {
        const result = ask(reference, [{ status: 'completed', conclusion: 'success' }]);
        expect(result.status).not.toBe(0);
        expect(result.stdout).toContain('Start this on main');
      }
    });

    it('refuses a commit that CI failed, is still testing or never tested', () => {
      const failed = ask('refs/heads/main', [{ status: 'completed', conclusion: 'failure' }]);
      expect(failed.status).not.toBe(0);
      expect(failed.stdout).toContain('it is: failure');
      expect(ask('refs/heads/main', [{ status: 'in_progress', conclusion: null }]).stdout).toContain('it is: in_progress');
      expect(ask('refs/heads/main', []).stdout).toContain('it is: missing');
    });
  });

  function choose(kind: string, tags: string[]) {
    mkdirSync(path.join(work, 'apps/web'), { recursive: true });
    writeFileSync(path.join(work, 'apps/web/package.json'), '{"version": "0.9.0"}');
    writeFileSync(path.join(work, 'tags.json'), JSON.stringify(tags.map((tag) => ({ ref: `refs/tags/${tag}` }))));
    rmSync(path.join(work, 'output'), { force: true });
    stub('gh', 'jq -r "${@: -1}" tags.json');
    const result = run(script(check, 'Choose the tag'), { KIND: kind });
    return { ...result, output: existsSync(path.join(work, 'output')) ? readFileSync(path.join(work, 'output'), 'utf8') : '' };
  }

  describe('when it chooses the tag', () => {
    it('takes the version of the packages', () => {
      expect(choose('release', []).output).toBe('tag=v0.9.0\n');
      expect(choose('release', ['v0.9.0-rc.1', 'v0.9.01']).output).toBe('tag=v0.9.0\n');
    });

    it('counts the candidates of that version', () => {
      expect(choose('candidate', []).output).toBe('tag=v0.9.0-rc.1\n');
      expect(choose('candidate', ['v0.9.0-rc.9', 'v0.9.0-rc.10', 'v0.9.0-rc.2']).output).toBe('tag=v0.9.0-rc.11\n');
    });

    it('refuses a version that is out, before anything is built', () => {
      for (const kind of ['release', 'candidate']) {
        const result = choose(kind, ['v0.9.0-rc.1', 'v0.9.0']);
        expect(result.status).not.toBe(0);
        expect(result.stdout).toContain('v0.9.0 is out already');
        expect(result.output).toBe('');
      }
      expect(build.needs).toBe('check');
    });
  });

  describe('when it decides what to publish', () => {
    const body = script(publish, 'Decide what to publish');

    function decide(tag: string, releases: string[], published = 'same', tags: string[] = []) {
      const name = `asciidocollab-${tag.slice(1)}.tar.gz.sha256`;
      mkdirSync(path.join(work, 'release/files'), { recursive: true });
      writeFileSync(path.join(work, 'release/files', name), 'same');
      writeFileSync(path.join(work, 'releases'), releases.map((line) => `${line}\n`).join(''));
      writeFileSync(path.join(work, 'tags.json'), JSON.stringify(tags.map((name) => ({ ref: `refs/tags/${name}` }))));
      rmSync(path.join(work, 'output'), { force: true });
      stub(
        'gh',
        `case "$2" in
           */matching-refs/tags/${tag}) jq -r "\${@: -1}" tags.json; exit ;;
           */contents/.github\\?ref=*) echo '[{"name": "workflows", "sha": "'"$(cat "workflows-\${2##*=}" 2>/dev/null || echo same)"'"}]' | jq -r "\${@: -1}"; exit ;;
         esac
         case "$2" in list) cat releases ;; download) mkdir -p published; printf ${published} > published/${name} ;; *) exit 1 ;; esac`,
      );
      const result = run(body, { TAG: tag, GITHUB_SHA: 'c0ffee' });
      const output = existsSync(path.join(work, 'output')) ? readFileSync(path.join(work, 'output'), 'utf8') : '';
      return { ...result, output: Object.fromEntries(output.trim().split('\n').map((line) => line.split('=', 2))) };
    }

    it('moves the minor version and latest for the first release, whatever else is released', () => {
      expect(decide('v0.9.0', ['site-media true', 'v0.9.0-rc.1 true']).output).toEqual({
        version: '0.9.0', released: 'false', moving: '0.9 latest', latest: 'true',
      });
    });

    it('moves nothing for a candidate', () => {
      expect(decide('v0.10.0-rc.1', ['v0.9.0 false']).output).toEqual({
        version: '0.10.0-rc.1', released: 'false', moving: '', latest: 'false',
      });
    });

    it('leaves latest at the newest version when an older one is fixed', () => {
      expect(decide('v0.9.10', ['v0.10.0 false', 'v0.9.9 false', 'v0.90.0 false']).output).toMatchObject({ moving: '0.9', latest: 'false' });
      expect(decide('v0.9.1', ['v0.9.2 false']).output).toMatchObject({ moving: '', latest: 'false' });
      expect(decide('v0.10.0', ['v0.9.9 false']).output).toMatchObject({ moving: '0.10 latest', latest: 'true' });
    });

    it('goes on with a release it already published, and refuses other images for it', () => {
      expect(decide('v0.9.0', ['v0.9.0 false']).output).toMatchObject({ released: 'true', moving: '0.9 latest' });
      const other = decide('v0.9.0', ['v0.9.0 false'], 'other');
      expect(other.status).not.toBe(0);
      expect(other.stdout).toContain('Release a new version');
      expect(other.output).not.toHaveProperty('moving');
    });

    it('stops when somebody made the tag in the meantime', () => {
      const result = decide('v0.9.0', [], 'same', ['v0.9.0-rc.1', 'v0.9.0']);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('Somebody made the tag v0.9.0');
      expect(decide('v0.9.0', [], 'same', ['v0.9.0-rc.1']).status).toBe(0);
    });

    it('stops before anything is published when a workflow file changed on main, as GitHub would refuse the tag', () => {
      writeFileSync(path.join(work, 'workflows-main'), 'other');
      const result = decide('v0.9.0', []);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('A workflow file changed on main');
      expect(decide('v0.9.0', ['v0.9.0 false']).status).toBe(0);
    });

    it('stops when GitHub does not answer', () => {
      stub('gh', 'exit 1');
      expect(run(body, { TAG: 'v0.9.0', GITHUB_SHA: 'c0ffee' }).status).not.toBe(0);
    });
  });

  describe('when it publishes', () => {
    const digests = Object.fromEntries(IMAGES.map((image, index) => [image, `sha256:${String(index).repeat(64)}`]));

    beforeEach(() => {
      mkdirSync(path.join(work, 'release'));
      writeFileSync(path.join(work, 'release/digests.json'), JSON.stringify(digests));
    });

    it('takes the artifact that was scanned, and no links in it', () => {
      const ids = [scan, publish].map(({ steps }) => steps.find(({ uses }) => uses?.startsWith('actions/download-artifact@'))?.with);
      for (const options of ids) expect(options).toMatchObject({ 'artifact-ids': '${{ needs.build.outputs.artifact }}' });
      const body = script(publish, 'The artifact holds plain files only');
      expect(run(body, {}).status).toBe(0);
      symlinkSync('/etc/passwd', path.join(work, 'release/link'));
      expect(run(body, {}).status).not.toBe(0);
    });

    it('copies every image to both registries under its version', () => {
      stub(
        'skopeo',
        `from="\${@: -2:1}"; echo "$from \${@: -1}" >> copies
         while [ "$1" != --digestfile ]; do shift; done
         jq -r --arg image "\${from##*:}" '.[$image]' release/digests.json > "$2"`,
      );
      expect(run(script(publish, 'Publish the images'), { VERSION: '0.9.0' }).status).toBe(0);
      expect(readFileSync(path.join(work, 'copies'), 'utf8').trim().split('\n')).toEqual(
        REGISTRIES.flatMap((registry) => IMAGES.map((image) => `oci:release/images:${image} docker://${registry}/${image}:0.9.0`)),
      );
    });

    it('stops when a registry has other bytes than the archive names', () => {
      stub('skopeo', 'echo sha256:other > digest');
      const result = run(script(publish, 'Publish the images'), { VERSION: '0.9.0' });
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('but the archive names sha256:000');
    });

    it('stops before the release when an image is private', () => {
      stub('skopeo', 'case "$*" in *docker.io/asciidocollab/web@sha256:5*) exit 1 ;; *--no-creds*) echo ok ;; *) exit 2 ;; esac');
      const result = run(script(publish, 'Anybody can download the images'), {});
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('docker.io/asciidocollab/web cannot be downloaded');
      const names = publish.steps.map(({ name }) => name);
      expect(names.indexOf('Anybody can download the images')).toBeLessThan(names.indexOf('Publish the tag and the release on GitHub'));
    });

    it('makes the tag on the commit that was built, and marks a candidate as a pre-release, and a release as the latest when it is', () => {
      stub('gh', String.raw`printf "%s\n" "$@" > arguments`);
      mkdirSync(path.join(work, 'release/files'));
      writeFileSync(path.join(work, 'release/files/asciidocollab.tar.gz'), '');
      const body = script(publish, 'Publish the tag and the release on GitHub');
      run(body, { TAG: 'v0.9.0-rc.1', GITHUB_SHA: 'c0ffee', VERSION: '0.9.0-rc.1', LATEST: 'false' });
      expect(readFileSync(path.join(work, 'arguments'), 'utf8')).toMatch(/^release\ncreate\nv0\.9\.0-rc\.1\nrelease\/files\/asciidocollab\.tar\.gz\n--target\nc0ffee\n[^]*--latest=false\n--prerelease\n/);
      run(body, { TAG: 'v0.9.0', GITHUB_SHA: 'c0ffee', VERSION: '0.9.0', LATEST: 'true' });
      expect(readFileSync(path.join(work, 'arguments'), 'utf8')).not.toContain('--prerelease');
    });

    it('moves the following tags after everything else, on both registries', () => {
      stub('skopeo', 'echo "${@: -1}" >> moved');
      const body = script(publish, 'Move the tags that follow the newest version');
      expect(run(body, { MOVING: '0.9 latest' }).status).toBe(0);
      const moved = readFileSync(path.join(work, 'moved'), 'utf8').trim().split('\n');
      expect(moved).toHaveLength(2 * REGISTRIES.length * IMAGES.length);
      expect(moved.slice(0, 12).every((name) => name.endsWith(':0.9'))).toBe(true);
      expect(moved.slice(12).every((name) => name.endsWith(':latest'))).toBe(true);
      expect(publish.steps.map(({ name }) => name).slice(-2)).toEqual(['Move the tags that follow the newest version', 'Sign out']);
    });
  });
});

describe('the scripts of a release', () => {
  let work: string;

  beforeEach(() => {
    work = mkdtempSync(path.join(tmpdir(), 'release-scripts-test-'));
    for (const folder of ['bin', 'docker', 'scripts/release', 'apps/web/scripts/lib', 'apps/api', 'packages/domain']) {
      mkdirSync(path.join(work, folder), { recursive: true });
    }
    for (const file of ['scripts/release/release-notes.mjs', 'scripts/release/dictionary-sources.mjs']) {
      writeFileSync(path.join(work, file), readFileSync(path.join(REPO, file)));
    }
    writeFileSync(path.join(work, 'docker/README.md'), 'version=1.2.3\n');
    for (const folder of ['apps/web', 'apps/api', 'packages/domain']) {
      writeFileSync(path.join(work, folder, 'package.json'), '{"version": "1.2.3"}');
    }
  });

  afterEach(() => {
    rmSync(work, { recursive: true, force: true });
  });

  function notes(tag: string, changelog: string) {
    writeFileSync(path.join(work, 'CHANGELOG.md'), changelog);
    const out = path.join(work, 'notes.md');
    const result = spawnSync('node', [path.join(work, 'scripts/release/release-notes.mjs'), '--tag', tag, '--out', out], { encoding: 'utf8' });
    return { ...result, text: result.status === 0 ? readFileSync(out, 'utf8') : '' };
  }

  function download(sha256: string) {
    const record = { language: 'German', copy: { file: 'de.tar', url: 'https://example.invalid/de.tar', sha256 } };
    writeFileSync(
      path.join(work, 'apps/web/scripts/lib/dictionary-notices.mjs'),
      `export const DICTIONARIES = ${JSON.stringify([{ language: 'Turkish' }, record])};`,
    );
    writeFileSync(path.join(work, 'bin/curl'), '#!/usr/bin/env bash\nwhile [ "$1" != -o ]; do shift; done; printf source > "$2"\n', { mode: 0o755 });
    return spawnSync('node', [path.join(work, 'scripts/release/dictionary-sources.mjs'), '--out', path.join(work, 'out')], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${path.join(work, 'bin')}:${process.env.PATH}` },
    });
  }

  const cleanLockfile = { results: [{ packages: [{ package: { name: 'yjs', version: '1.0.0', ecosystem: 'npm' } }, { package: { name: 'prawn', version: '1.0.0', ecosystem: 'RubyGems' } }] }] };

  function scan(found: unknown, exit: number, nodeReleases: { version: string; security: boolean }[] = [], lockfile: unknown = cleanLockfile) {
    writeFileSync(path.join(work, 'report.json'), JSON.stringify(found));
    writeFileSync(path.join(work, 'lockfile.json'), JSON.stringify(lockfile));
    writeFileSync(path.join(work, 'node.json'), JSON.stringify(nodeReleases));
    writeFileSync(path.join(work, 'bin/curl'), `#!/usr/bin/env bash\nwhile [ "$1" != -o ]; do shift; done; cp ${work}/node.json "$2"\n`, { mode: 0o755 });
    writeFileSync(
      path.join(work, 'bin/skopeo'),
      `#!/usr/bin/env bash
      if [ "$1" = inspect ]; then echo '{"config": {"Env": ["PATH=/bin", "NODE_VERSION=24.9.0"]}}'; exit; fi
      to="\${@: -1}"; to="\${to#docker-archive:}"; echo > "\${to%%:*}"\n`,
      { mode: 0o755 },
    );
    writeFileSync(path.join(work, 'bin/osv-scanner'), `#!/usr/bin/env bash\necho "scanner log" >&2\n[ "$2" = source ] && { cat ${work}/lockfile.json; exit; }\ncat ${work}/report.json; exit ${exit}\n`, { mode: 0o755 });
    return spawnSync('bash', [path.join(REPO, 'scripts/release/scan-images.sh'), 'layout', 'api', 'web'], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${path.join(work, 'bin')}:${process.env.PATH}` },
    });
  }

  describe('the notes', () => {
    it('are the section of the version, with links that work outside the repository', () => {
      const { text } = notes('v1.2.3', [
        '# Changelog', '', '## 1.2.30', '', 'Later.', '', '## 1.2.3 (2027-01-10)', '', 'A line that', 'goes on. See [it](docker/README.md#x).', '',
        '- One [a](https://a.example/)', '  more', '- Two', '', '### More', 'Text', '', '## 1.2.2', '', 'Older.',
      ].join('\n'));
      expect(text).toContain(
        'A line that goes on. See [it](https://github.com/asciidocollab/asciidocollab/blob/v1.2.3/docker/README.md#x).\n\n' +
          '- One [a](https://a.example/) more\n- Two\n\n### More\nText\n\n## Install or upgrade\n',
      );
      expect(text).toContain('\nversion=1.2.3\n');
      expect(text).not.toMatch(/Later|Older|candidate/);
    });

    it('keep nested lists, tables and code blocks as they are', () => {
      const kept = '- One\n  - nested\n  - nested too\n\n1. First\n   - nested\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nRun:\n```bash\ncd docker\n./up.sh\n```\nDone.';
      expect(notes('v1.2.3', `## 1.2.3\n\n${kept}\n`).text).toContain(`${kept}\n\n## Install or upgrade`);
    });

    it('are refused while the changelog says the version is not released, except for a candidate', () => {
      const changelog = '## 1.2.3 (not released yet)\n\nText.\n';
      expect(notes('v1.2.3', changelog).stderr).toContain('still says that 1.2.3 is not released yet');
      expect(notes('v1.2.3-rc.1', changelog).text).toContain('\nversion=1.2.3-rc.1\n');
      expect(notes('v1.2.3-rc.1', changelog).text).toMatch(/^A candidate for 1\.2\.3.*\n\nText\.\n/);
    });

    it('are refused while the guide installs another version', () => {
      writeFileSync(path.join(work, 'docker/README.md'), 'version=1.2.2\n');
      expect(notes('v1.2.3', '## 1.2.3\n').stderr).toContain('docker/README.md tells people to install version=1.2.2');
    });

    it('are refused for a tag that is no version, another version, or one without changes', () => {
      for (const tag of ['v1.2', '1.2.3', 'v1.2.3-beta', 'v1.2.3; true']) {
        expect(notes(tag, '## 1.2.3\n').stderr).toContain('is not a release tag');
      }
      expect(notes('v1.2.4', '## 1.2.4\n').stderr).toContain('has version 1.2.3, but the release is v1.2.4');
      expect(notes('v1.2.3', '## 1.2.2\n').stderr).toContain('no section for 1.2.3');
    });
  });

  describe('the dictionary sources', () => {
    it('are downloaded when they are what was checked', () => {
      const result = download('41cf6794ba4200b839c53531555f0f3998df4cbb01a4d5cb0b94e3ca5e23947d');
      expect(result.stderr).toBe('');
      expect(readFileSync(path.join(work, 'out/de.tar'), 'utf8')).toBe('source');
    });

    it('stop the release when one changed', () => {
      const result = download('0'.repeat(64));
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('The source of the German dictionary');
    });

    it('exist for every dictionary that is used under the GPL', () => {
      const records = spawnSync('node', ['-e', `import('${path.join(REPO, 'apps/web/scripts/lib/dictionary-notices.mjs')}').then(({ DICTIONARIES }) =>
        console.log(JSON.stringify(DICTIONARIES.filter(({ use }) => use.startsWith('GNU')).map(({ code, copy }) => [code, copy?.sha256.length]))))`], { encoding: 'utf8' });
      expect(JSON.parse(records.stdout)).toEqual([['de', 64], ['it', 64], ['uk', 64]]);
    });
  });

  describe('the scan of the images', () => {
    const busybox = { name: 'busybox', version: '1.38.0-r9', ecosystem: 'Alpine:v3.25' };

    /** A report on busybox with these advisories, each as its name, its score and the version with the fix. */
    function report(...advisories: [string, string, string?][]) {
      return {
        results: [{
          packages: [{
            package: busybox,
            vulnerabilities: advisories.map(([id, , fixed]) => ({
              id,
              affected: [
                { package: { name: 'busybox', ecosystem: 'Alpine:v3.24' }, ranges: [{ events: [{ fixed: '1.37.0-r1' }] }] },
                { package: busybox, ranges: [{ events: [{ introduced: '0' }, ...(fixed === undefined ? [] : [{ fixed }])] }] },
              ],
            })),
            groups: advisories.map(([id, score]) => ({ ids: [id], max_severity: score })),
          }],
        }],
      };
    }

    it('passes without advisories, and with ones below High, which it prints with their fix', () => {
      expect(scan(report(), 0).status).toBe(0);
      const result = scan(report(['CVE-1', '6.9', '1.38.0-r12'], ['CVE-2', '']), 1);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('6.9\tbusybox\t1.38.0-r9\tCVE-1\tfixed in 1.38.0-r12\n');
      expect(result.stdout).toContain('?\tbusybox\t1.38.0-r9\tCVE-2\tno fix yet\n');
      expect(result.stdout).toContain('::warning::The scan found 2 known vulnerabilities without a rating');
    });

    it('fails on one rated High or worse, after scanning every image', () => {
      const result = scan(report(['CVE-1', '10.0'], ['CVE-2', '7.0'], ['CVE-3', '6.9']), 1);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('── web');
      expect(result.stderr).toContain('malware: 4.');
    });

    it('fails when a later Node.js of the same major version fixes a vulnerability', () => {
      const harmless = [{ version: 'v24.10.0', security: false }, { version: 'v24.9.0', security: true }, { version: 'v24.8.1', security: true }, { version: 'v25.1.0', security: true }];
      expect(scan(report(), 0, harmless).status).toBe(0);
      const result = scan(report(), 0, [{ version: 'v24.10.1', security: true }, ...harmless]);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('Node.js 24.9.0 has vulnerabilities that were fixed in v24.10.1.');
    });

    it('fails on a package of the lockfiles, which the scripts of the web app and the PDF engine may hold', () => {
      const dompurify = { name: 'dompurify', version: '3.0.0', ecosystem: 'npm' };
      const lockfile = { results: [{ packages: [{ package: dompurify, groups: [{ ids: ['GHSA-1'], max_severity: '8.1' }] }, ...cleanLockfile.results[0].packages] }] };
      const result = scan(report(), 0, [], lockfile);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('── pnpm-lock.yaml\n8.1\tdompurify\t3.0.0\tGHSA-1');
      expect(result.stdout).toContain('── Gemfile.lock\n8.1');
      expect(scan(report(), 0, [], { results: [] }).stderr).toContain('The scan of pnpm-lock.yaml failed.');
    });

    it('fails on malware, which has no rating', () => {
      const result = scan(report(['GHSA-1 MAL-2027-1', '']), 1);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('malware: 2.');
      expect(result.stdout).not.toContain('::warning::');
    });

    it('fails when an image could not be scanned', () => {
      for (const failed of [scan(report(), 127), scan({ results: [] }, 0), scan('', 0)]) {
        expect(failed.status).toBe(1);
        expect(failed.stderr).toContain('scanner log\nThe scan of api failed.');
      }
    });
  });
});
