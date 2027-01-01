import type { DocumentRooms } from '../../src/extensions/deleted-documents';
import type { ProjectRooms } from '../../src/extensions/deleted-projects';

/** For an internal server whose test deletes nothing. */
export const noRoomsToClose: { projectRooms: ProjectRooms; documentRooms: DocumentRooms } = {
  projectRooms: { closeProject: async () => 0 },
  documentRooms: { findDeleted: async () => [], end: async () => 0 },
};
