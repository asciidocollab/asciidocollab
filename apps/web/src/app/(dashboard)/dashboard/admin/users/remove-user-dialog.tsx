"use client";

import { useEffect, useState } from "react";
import { UserMinus } from "lucide-react";
import { AppDialog } from "@/components/ui/app-dialog";
import { Button } from "@/components/ui/button";
import { adminApi, type AdminUser, type NamedProject } from "@/lib/api";
import { countOfProjects, ProjectNames } from "./project-names";

/** The projects that the removal hands to the viewer, or why they are not known. */
type Transfers = NamedProject[] | "loading" | "failed";

/** Why nobody can be removed yet, or false. */
function whyNot(transfers: Transfers): string | false {
  if (transfers === "loading") return "Wait until the affected projects have loaded";
  return transfers === "failed" && "The list of affected projects could not be loaded";
}

/** Says how many projects the viewer will get. */
function sumOf(projects: readonly NamedProject[]): string {
  if (projects.length === 0) return "No project will be transferred to you.";
  return `${countOfProjects(projects.length)} without another owner will be transferred to you:`;
}

interface RemoveUserDialogProperties {
  /** Who is to be removed. Give the dialog the person's id as its key: what it loads is about this person only. */
  user: AdminUser;
  /** Whether the removal is on its way. */
  busy: boolean;
  /** Closes the dialog with nobody removed. */
  onClose: () => void;
  // Removes the person; it receives the projects that were shown.
  onConfirm: (shown: NamedProject[]) => void;
}

/**
 * Asks whether to remove a person, and names the projects that this hands to the viewer. Nobody can be
 * removed before the list is there; a failed read is shown as such, as no list would read as "no project".
 * The list can change until the removal, which goes on all the same: otherwise anybody could keep a person from
 * being removed.
 */
export function RemoveUserDialog({ user, busy, onClose, onConfirm }: RemoveUserDialogProperties) {
  const [transfers, setTransfers] = useState<Transfers>("loading");
  const projects = Array.isArray(transfers) ? transfers : null;

  useEffect(() => {
    let open = true;
    const show = (next: Transfers) => {
      if (open) setTransfers(next);
    };
    adminApi.getUserRemovalPreview(user.id).then((preview) => show(preview.projectsToTransfer)).catch(() => show("failed"));
    return () => {
      open = false;
    };
  }, [user.id]);

  return (
    <AppDialog
      open
      onOpenChange={(open) => { if (!open) onClose(); }}
      icon={UserMinus}
      tone="destructive"
      risk="The account is deleted. This action cannot be undone."
      title={`Remove ${user.displayName}?`}
      description="They can no longer sign in, and they leave every project. Their AI assistants lose their access."
      error={transfers === "failed" ? "The projects this would transfer to you could not be loaded, so nothing can be removed yet. Close this and try again." : null}
      body="fill"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="destructive" onClick={() => onConfirm(projects ?? [])} busy={busy} disabledReason={whyNot(transfers)}>
            Remove
          </Button>
        </>
      }
    >
      {transfers === "loading" && <p className="text-sm text-muted-foreground">Looking for projects that would be transferred to you…</p>}
      {projects && (
        <div className="flex min-h-0 flex-col gap-2 text-sm">
          <p>{sumOf(projects)}</p>
          {projects.length > 0 && <ProjectNames projects={projects} />}
          <p className="text-muted-foreground">
            This is how it is now. If it changes before you press Remove, you will see what was transferred.
          </p>
        </div>
      )}
    </AppDialog>
  );
}
