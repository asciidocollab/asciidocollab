"use client";

import { useEffect, useState } from "react";
import { UserMinus } from "lucide-react";
import { AppDialog } from "@/components/ui/app-dialog";
import { Button } from "@/components/ui/button";
import { adminApi, type AdminUser } from "@/lib/api";

/** The projects that the removal hands to the viewer, or why they are not known. */
type Transfers = Array<{ id: string; name: string }> | "loading" | "failed";

/** Why nobody can be removed yet, or false. */
function whyNot(transfers: Transfers): string | false {
  if (transfers === "loading") return "Wait until the affected projects have loaded";
  return transfers === "failed" && "The list of affected projects could not be loaded";
}

interface RemoveUserDialogProperties {
  /** Who is to be removed. Give the dialog the person's id as its key: what it loads is about this person only. */
  user: AdminUser;
  /** Whether the removal is on its way. */
  busy: boolean;
  /** Closes the dialog with nobody removed. */
  onClose: () => void;
  /** Removes the person. */
  onConfirm: () => void;
}

/**
 * Asks whether to remove a person, and names the projects that this hands to the viewer. Nobody can be
 * removed before the list is there; a failed read is shown as such, as no list would read as "no project".
 */
export function RemoveUserDialog({ user, busy, onClose, onConfirm }: RemoveUserDialogProperties) {
  const [transfers, setTransfers] = useState<Transfers>("loading");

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
      description="They can no longer sign in."
      error={transfers === "failed" ? "The projects this would transfer to you could not be loaded, so nothing can be removed yet. Close this and try again." : null}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="destructive" onClick={onConfirm} busy={busy} disabledReason={whyNot(transfers)}>
            Remove
          </Button>
        </>
      }
    >
      {transfers === "loading" && <p className="text-sm text-muted-foreground">Looking for projects that would be transferred to you…</p>}
      {Array.isArray(transfers) && transfers.length === 0 && <p className="text-sm">No project will be transferred to you.</p>}
      {Array.isArray(transfers) && transfers.length > 0 && (
        <div className="space-y-1 text-sm">
          <p>These projects will be transferred to you:</p>
          <ul className="list-disc pl-4">
            {transfers.map((project) => <li key={project.id}>{project.name}</li>)}
          </ul>
        </div>
      )}
    </AppDialog>
  );
}
