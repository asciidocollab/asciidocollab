/** Who joins a project, and in which role. */
export interface AddMemberDto {
  /** ID of the person, as the user search returned it. */
  userId: string;
  /** The role they get. */
  role: 'viewer' | 'editor' | 'owner';
}
