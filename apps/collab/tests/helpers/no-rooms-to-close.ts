import type { DocumentRooms } from '../../src/extensions/deleted-documents';
import type { ProjectRooms } from '../../src/extensions/deleted-projects';
import type { ConnectionChecks } from '../../src/extensions/open-connections';

/** For an internal server whose test deletes nothing. */
export const noRoomsToClose: { projectRooms: ProjectRooms; documentRooms: DocumentRooms; connectionChecks: Pick<ConnectionChecks, 'check'> } = {
  projectRooms: { closeProject: async () => 0 },
  connectionChecks: { check: async () => 0 },
  documentRooms: { findDeleted: async () => [], end: async () => 0 },
};
