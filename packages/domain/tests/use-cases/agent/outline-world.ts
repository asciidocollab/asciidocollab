import { FileNode, FileNodeId, FileNodeType, FilePath, PathPattern, ProjectId } from '../../../src';
import type { AgentScope } from '@asciidocollab/primitives';
import type { OutlineRights } from '../../../src';

export const PROJECT = ProjectId.create('550e8400-e29b-41d4-a716-446655440011');

const ROOT = FileNodeId.create('550e8400-e29b-41d4-a716-446655440101');

/** A file of the project, whose id says its number. */
export const fileOf = (number: number, path: string): FileNode =>
  new FileNode(FileNodeId.create(`550e8400-e29b-41d4-a716-${String(number).padStart(12, '0')}`), PROJECT, ROOT, path.split('/').at(-1) ?? path, FileNodeType.create('file'), FilePath.create(`/${path}`));

/** What an agent with these path patterns may see. */
export const rightsTo = (patterns: readonly string[] = [], scopes: readonly AgentScope[] = ['files:read']): OutlineRights => ({
  scopes,
  pathPatterns: patterns.map((pattern) => PathPattern.create(pattern)),
});
