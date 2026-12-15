export function workspaceProfile(name?: string) {
  const userDisplayName = name?.trim() || 'Workspace';
  return {
    userDisplayName,
    userInitials: Array.from(userDisplayName)[0].toUpperCase(),
  };
}

export type WorkspaceProfile = ReturnType<typeof workspaceProfile>;
