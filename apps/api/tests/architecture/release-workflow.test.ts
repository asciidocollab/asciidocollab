import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
  steps: Step[];
}
interface Workflow {
  on: unknown;
  permissions: Record<string, string>;
  jobs: Record<'check' | 'build' | 'scan' | 'publish', Job>;
}

const workflow: Workflow = parse(readFileSync(path.join(REPO, '.github/workflows/release.yml'), 'utf8'));
const { check, build, scan, publish } = workflow.jobs;

const read = (file: string) => readFileSync(path.join(REPO, file), 'utf8');

describe('the release workflow', () => {
  let work: string;

  beforeEach(() => {
    work = mkdtempSync(path.join(tmpdir(), 'release-workflow-test-'));
    mkdirSync(path.join(work, 'bin'));
    cpSync(path.join(REPO, 'scripts/release'), path.join(work, 'scripts/release'), { recursive: true });
  });

  afterEach(() => {
    rmSync(work, { recursive: true, force: true });
  });

  /** Puts a program in front of the real one. */
  function stub(name: string, body: string) {
    writeFileSync(path.join(work, 'bin', name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(path.join(work, 'bin', name), 0o755);
  }

  /** Runs a script of scripts/release as the runner does. */
  function run(script: string, parameters: string[], environment: Record<string, string>) {
    return spawnSync(path.join(work, 'scripts/release', script), parameters, {
      cwd: work,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${path.join(work, 'bin')}:${process.env.PATH}`,
        GITHUB_ACTOR: 'maintainer',
        GITHUB_OUTPUT: path.join(work, 'output'),
        GITHUB_REPOSITORY: 'asciidocollab/asciidocollab',
        GITHUB_SHA: 'c0ffee',
        ...environment,
      },
    });
  }

  it('starts by hand alone, and makes a candidate unless told otherwise', () => {
    expect(workflow.on).toEqual({
      workflow_dispatch: { inputs: { kind: expect.objectContaining({ options: ['candidate', 'release'], default: 'candidate' }) } },
    });
  });

  it('gives its secrets to the approved job alone, and that job runs one script and installs nothing', () => {
    expect(JSON.stringify([check, build, scan])).not.toMatch(/secrets\.|write"/);
    expect(workflow.permissions).toEqual({});
    expect(publish.environment).toBe('release');
    expect([publish.needs].flat()).toEqual(['check', 'build', 'scan']);
    expect(publish.steps.flatMap(({ uses }) => uses?.split('@')[0] ?? [])).toEqual(['actions/checkout', 'actions/download-artifact']);
    expect(publish.steps.flatMap(({ run: command }) => command ?? [])).toEqual(['scripts/release/publish.sh "$RUNNER_TEMP/release"']);
  });

  it('keeps its scripts in files', () => {
    const commands = [check, build, scan, publish].flatMap((job) => job.steps.flatMap((step) => step.run ?? []));
    for (const command of commands) expect(command.trim().split('\n').length).toBeLessThanOrEqual(2);
  });

  it('scans and publishes the same artifact', () => {
    for (const { steps } of [scan, publish]) {
      const download = steps.find(({ uses }) => uses?.startsWith('actions/download-artifact@'));
      expect(download?.with).toMatchObject({ 'artifact-ids': '${{ needs.build.outputs.artifact }}' });
    }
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
    const compose = read('docker/docker-compose.prod.yml');
    const used = new Set([...compose.matchAll(/image: asciidocollab\/([\w-]+):latest/g)].map(([, name]) => name));
    expect([...used].toSorted()).toEqual([...IMAGES].toSorted());
    expect(scan.steps.at(-1)?.run).toContain(IMAGES.join(' '));
    expect(read('scripts/release/build.sh')).toContain(`{${IMAGES.join(',')}}`);
    expect(read('scripts/release/publish.sh')).toContain(`IMAGES=(${IMAGES.join(' ')})`);
  });

  describe('before it builds', () => {
    const passed = [{ status: 'completed', conclusion: 'success' }];

    function prepare({ kind = 'release', ref: reference = 'refs/heads/main', runs = passed, tags = [] }: {
      kind?: string;
      ref?: string;
      runs?: { status: string; conclusion: string | null }[];
      tags?: string[];
    }) {
      for (const [folder, file, text] of [
        ['apps/web', 'package.json', '{"version": "0.9.0"}'],
        ['packages/domain', 'package.json', '{"version": "0.9.0"}'],
        ['docker', 'README.md', 'version=0.9.0\n'],
        ['.', 'CHANGELOG.md', '## 0.9.0\n\nThe first.\n'],
        ['.', 'runs.json', JSON.stringify({ workflow_runs: runs })],
        ['.', 'tags.json', JSON.stringify(tags.map((tag) => ({ ref: `refs/tags/${tag}` })))],
      ]) {
        mkdirSync(path.join(work, folder), { recursive: true });
        writeFileSync(path.join(work, folder, file), text);
      }
      rmSync(path.join(work, 'output'), { force: true });
      stub(
        'gh',
        `case "$*" in
           *'/ci.yml/runs?head_sha=c0ffee&branch=main&event=push '*) jq -r "\${@: -1}" runs.json ;;
           *'/matching-refs/tags/v0.9.0 '*) jq -r "\${@: -1}" tags.json ;;
           *) exit 1 ;;
         esac`,
      );
      const result = run('prepare.sh', [], { KIND: kind, GITHUB_REF: reference });
      const output = path.join(work, 'output');
      return { ...result, output: existsSync(output) ? readFileSync(output, 'utf8') : '' };
    }

    it('takes the version of the packages', () => {
      expect(prepare({}).output).toBe('tag=v0.9.0\n');
      expect(prepare({ tags: ['v0.9.0-rc.1', 'v0.9.01'] }).output).toBe('tag=v0.9.0\n');
    });

    it('counts the candidates of that version', () => {
      expect(prepare({ kind: 'candidate' }).output).toBe('tag=v0.9.0-rc.1\n');
      expect(prepare({ kind: 'candidate', tags: ['v0.9.0-rc.9', 'v0.9.0-rc.10', 'v0.9.0-rc.2'] }).output).toBe('tag=v0.9.0-rc.11\n');
    });

    it.each([
      ['another branch', { ref: 'refs/heads/fix' }, 'Start this on main'],
      ['a tag', { ref: 'refs/tags/main' }, 'Start this on main'],
      ['a commit that CI failed', { runs: [{ status: 'completed', conclusion: 'failure' }] }, 'it is: failure'],
      ['a commit that CI is still testing', { runs: [{ status: 'in_progress', conclusion: null }] }, 'it is: in_progress'],
      ['a commit that CI never tested', { runs: [] }, 'it is: missing'],
      ['a version that is out', { tags: ['v0.9.0-rc.1', 'v0.9.0'] }, 'v0.9.0 is out already'],
      ['a candidate of a version that is out', { kind: 'candidate', tags: ['v0.9.0'] }, 'v0.9.0 is out already'],
    ])('refuses %s', (_what, state, message) => {
      const result = prepare(state);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(message);
      expect(result.output).toBe('');
    });

    it('refuses a version that the repository is not ready for', () => {
      prepare({});
      writeFileSync(path.join(work, 'CHANGELOG.md'), '## 0.8.0\n');
      const result = run('prepare.sh', [], { KIND: 'release', GITHUB_REF: 'refs/heads/main' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('no section for 0.9.0');
    });
  });

  describe('when it publishes', () => {
    const digests = Object.fromEntries(IMAGES.map((image, index) => [image, `sha256:${String(index).repeat(64)}`]));
    const copies = (tag: string) => REGISTRIES.flatMap((registry) => IMAGES.map((image) => `copy ${image} ${registry}/${image}:${tag}`));

    /** Publishes, and tells what it did to GitHub and to the registries, in order. */
    function publishAll({ tag = 'v0.9.0', releases = [], tags = [], published = 'same', workflows = 'same', private: hidden = 'none', otherBytes = 'none' }: {
      tag?: string;
      releases?: string[];
      tags?: string[];
      published?: string;
      workflows?: string;
      private?: string;
      otherBytes?: string;
    }) {
      const sum = `asciidocollab-${tag.slice(1)}.tar.gz.sha256`;
      mkdirSync(path.join(work, 'release/files'), { recursive: true });
      writeFileSync(path.join(work, 'release/files', sum), 'same');
      writeFileSync(path.join(work, 'release/digests.json'), JSON.stringify(digests));
      writeFileSync(path.join(work, 'releases'), releases.map((line) => `${line}\n`).join(''));
      writeFileSync(path.join(work, 'tags.json'), JSON.stringify(tags.map((name) => ({ ref: `refs/tags/${name}` }))));
      writeFileSync(path.join(work, 'log'), '');
      stub(
        'gh',
        `case "$1 $2" in
           'release list') cat releases ;;
           'release download') mkdir -p "\${@: -1}"; printf ${published} > "\${@: -1}/${sum}" ;;
           'release create') shift 2; echo "release $*" >> log ;;
           'api '*/matching-refs/tags/${tag}) jq -r "$4" tags.json ;;
           'api '*/contents/.github\\?ref=main) echo '[{"name": "workflows", "sha": "${workflows}"}]' | jq -r "$4" ;;
           'api '*/contents/.github\\?ref=c0ffee) echo '[{"name": "workflows", "sha": "same"}]' | jq -r "$4" ;;
           *) exit 1 ;;
         esac`,
      );
      stub(
        'skopeo',
        `case "$1" in
           login) echo "login $2 $4 $(cat)" >> log ;;
           copy)
             from="\${@: -2:1}"; to="\${@: -1}"; echo "copy \${from##*:} \${to#docker://}" >> log
             while [ "$1" != --digestfile ]; do shift; done
             if [ "\${from##*:}" = ${otherBytes} ]; then echo sha256:other; else jq -r --arg image "\${from##*:}" '.[$image]' release/digests.json; fi > "$2" ;;
           inspect) case "$*" in *--no-creds*) ;; *) exit 2 ;; esac; case "$*" in *${hidden}*) exit 1 ;; esac ;;
         esac`,
      );
      const result = run('publish.sh', ['release'], { TAG: tag, GH_TOKEN: 'github', DOCKERHUB_USER: 'hub', DOCKERHUB_TOKEN: 'secret' });
      return { ...result, log: readFileSync(path.join(work, 'log'), 'utf8').trim().split('\n').filter((line) => line !== '') };
    }

    const signedIn = ['login ghcr.io maintainer github', 'login docker.io hub secret'];

    it('publishes the images, then the tag with the release, and moves the following tags last', () => {
      const { status, log } = publishAll({ releases: ['site-media true', 'v0.9.0-rc.1 true'] });
      expect(status).toBe(0);
      expect(log).toEqual([
        ...signedIn,
        ...copies('0.9.0'),
        'release v0.9.0 release/files/asciidocollab-0.9.0.tar.gz.sha256 --target c0ffee --title AsciiDoCollab 0.9.0 --notes-file release/notes.md --latest=true',
        ...copies('0.9'),
        ...copies('latest'),
      ]);
    });

    it('marks a candidate as a pre-release, and moves nothing for it', () => {
      const { log } = publishAll({ tag: 'v0.10.0-rc.1', releases: ['v0.9.0 false'] });
      expect(log.slice(signedIn.length, -1)).toEqual(copies('0.10.0-rc.1'));
      expect(log.at(-1)).toMatch(/^release v0\.10\.0-rc\.1 .* --latest=false --prerelease$/);
    });

    it.each([
      ['v0.9.10', ['v0.10.0 false', 'v0.9.9 false', 'v0.90.0 false'], 'Tags: 0.9.10 0.9\n'],
      ['v0.9.1', ['v0.9.2 false'], 'Tags: 0.9.1 \n'],
      ['v0.10.0', ['v0.9.9 false'], 'Tags: 0.10.0 0.10 latest\n'],
    ])('leaves latest at the newest version when it publishes %s beside %s', (tag, releases, line) => {
      expect(publishAll({ tag, releases }).stdout).toContain(line);
    });

    it('goes on with a release that is out already, without making it again', () => {
      const { status, log } = publishAll({ releases: ['v0.9.0 false'], workflows: 'other' });
      expect(status).toBe(0);
      expect(log).toEqual([...signedIn, ...copies('0.9.0'), ...copies('0.9'), ...copies('latest')]);
    });

    it.each([
      ['other images are out under that version', { releases: ['v0.9.0 false'], published: 'other' }, 'Release a new version'],
      ['somebody made the tag in the meantime', { tags: ['v0.9.0-rc.1', 'v0.9.0'] }, 'Somebody made the tag v0.9.0'],
      ['a workflow file changed on main, as GitHub would refuse the tag', { workflows: 'other' }, 'A workflow file changed on main'],
    ])('publishes nothing when %s', (_what, state, message) => {
      const result = publishAll(state);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(message);
      expect(result.log).toEqual([]);
    });

    it('publishes nothing when the artifact holds a link', () => {
      mkdirSync(path.join(work, 'release'));
      symlinkSync('/etc/passwd', path.join(work, 'release/link'));
      const result = publishAll({});
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('something else than files: release/link');
      expect(result.log).toEqual([]);
    });

    it('stops when a registry has another image than the archive names', () => {
      const result = publishAll({ otherBytes: 'api' });
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('ghcr.io/asciidocollab/api has the digest sha256:other, but the archive names sha256:111');
      expect(result.log).toEqual([...signedIn, ...copies('0.9.0').slice(0, 2)]);
    });

    it('makes no release while an image is private', () => {
      const result = publishAll({ private: 'docker.io/asciidocollab/web@sha256:5' });
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('docker.io/asciidocollab/web cannot be downloaded');
      expect(result.log).toEqual([...signedIn, ...copies('0.9.0')]);
    });

    it('publishes nothing when GitHub does not answer', () => {
      publishAll({});
      stub('gh', 'exit 1');
      writeFileSync(path.join(work, 'log'), '');
      expect(run('publish.sh', ['release'], { TAG: 'v0.9.0', GH_TOKEN: '', DOCKERHUB_USER: '', DOCKERHUB_TOKEN: '' }).status).not.toBe(0);
      expect(readFileSync(path.join(work, 'log'), 'utf8')).toBe('');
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

  function scan(found: unknown, exit: number, nodeReleases: { version: string; security: boolean }[] = [], lockfile: unknown = cleanLockfile, images = ['api', 'web']) {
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
    return spawnSync('bash', [path.join(REPO, 'scripts/release/scan-images.sh'), 'layout', ...images], {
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
    const fastify = { name: 'fastify', version: '5.8.0', ecosystem: 'npm' };

    /** A report on busybox with these advisories, each as its name, its score and the version with the fix. */
    function report(...advisories: [string, string, string?][]) {
      return {
        results: [{
          packages: [{ package: fastify }, {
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

    /** The report without advisories, as it is when the scanner could not read one kind of package. */
    function reportWithout(missing: object) {
      return { results: [{ packages: [busybox, fastify].filter((found) => found !== missing).map((found) => ({ package: found })) }] };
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

    it('fails when the Go programs of the git worker were not read', () => {
      const result = scan(report(), 0, [], cleanLockfile, ['git-worker']);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('The scan of git-worker failed.');
      const withGo = { results: [...report().results, { packages: [{ package: { name: 'stdlib', version: '1.27.5', ecosystem: 'Go' } }] }] };
      expect(scan(withGo, 0, [], cleanLockfile, ['git-worker']).status).toBe(0);
    });

    it('fails when an image could not be scanned, or only its Alpine or its npm packages were', () => {
      for (const failed of [scan(report(), 127), scan({ results: [] }, 0), scan('', 0), scan(reportWithout(fastify), 0), scan(reportWithout(busybox), 0)]) {
        expect(failed.status).toBe(1);
        expect(failed.stderr).toContain('scanner log\nThe scan of api failed.');
      }
    });
  });
});
