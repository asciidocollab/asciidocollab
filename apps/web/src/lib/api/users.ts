/**
 * User-directory API client (user search).
 */
import type { UserSearchResultDto } from '@asciidocollab/shared';
import { apiRequest } from '@/lib/api/transport';

/** Somebody an owner can add to their project, their address shortened. */
export type UserSearchResult = UserSearchResultDto;

export const usersApi = {
  async search(
    query: string,
    projectId: string,
  ): Promise<{ /** Wrapper object containing the search results. */
  data: { /** People who can be added to the project. */
  users: UserSearchResult[] } }> {
    const parameters = new URLSearchParams({ q: query, projectId });
    return apiRequest(`/api/users/search?${parameters.toString()}`);
  },
};
