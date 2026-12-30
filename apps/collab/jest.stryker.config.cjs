const fs = require('node:fs');
const path = require('node:path');

const baseConfig = require('./jest.config.cjs');

/** The repository root, found from this file or from its copy in Stryker's sandbox, which lies deeper. */
function repositoryRoot(directory) {
  return fs.existsSync(path.join(directory, 'pnpm-workspace.yaml')) ? directory : repositoryRoot(path.dirname(directory));
}

/**
 * The Jest config of a Stryker run, which works in a copy of this package alone. Some suites import the
 * contract tests and helpers of the domain by a relative path, which leads nowhere from there.
 *
 * @type {import('jest').Config}
 */
module.exports = {
  ...baseConfig,
  moduleNameMapper: {
    [String.raw`^(?:\.\./)+packages/domain/tests/(.*?)(?:\.js)?$`]: path.join(repositoryRoot(__dirname), 'packages/domain/tests/$1'),
    ...baseConfig.moduleNameMapper,
  },
};
