/** Somebody an owner can add to their project. */
export interface UserSearchResultDto {
  /** Unique user identifier, which adding the person takes. */
  userId: string;
  /** User's display name. */
  displayName: string;
  /** Enough of the address to recognize the person by, such as `a•••@example.com`; never the whole of it. */
  maskedEmail: string;
}
