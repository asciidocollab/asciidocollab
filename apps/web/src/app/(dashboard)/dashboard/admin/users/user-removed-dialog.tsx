"use client";

import { UserMinus } from "lucide-react";
import { AppDialog } from "@/components/ui/app-dialog";
import { Button } from "@/components/ui/button";
import type { NamedProject } from "@/lib/api";
import { countOfProjects, ProjectNames } from "./project-names";

/** A removal that is done. */
export interface RemovedUser {
  /** Who was removed. */
  name: string;
  /** The projects that the question before the removal showed. */
  announced: readonly NamedProject[];
  /** The projects that the viewer took over. */
  takenOver: readonly NamedProject[];
}

interface UserRemovedDialogProperties {
  /** What was done. */
  removed: RemovedUser;
  /** Closes the dialog. */
  onClose: () => void;
}

/** Says how many projects the viewer got. */
function sumOf(takenOver: readonly NamedProject[]): string {
  if (takenOver.length === 0) return "No project was transferred to you.";
  return `${countOfProjects(takenOver.length)} ${takenOver.length === 1 ? "was" : "were"} transferred to you:`;
}

/** Says what became of announced projects that were not transferred. */
function restOf(left: number): string {
  if (left === 1) return "1 project from the first list was not transferred: it has another owner or was deleted.";
  return `${countOfProjects(left)} from the first list were not transferred: they have another owner or were deleted.`;
}

/**
 * Lists the projects that a removal gave to the viewer. Others can change who owns what until the very moment of
 * the removal, so the list can differ from the one shown before, and it says where.
 */
export function UserRemovedDialog({ removed, onClose }: UserRemovedDialogProperties) {
  const { name, announced, takenOver } = removed;
  const expected = new Set(announced.map((project) => project.id));
  const taken = new Set(takenOver.map((project) => project.id));
  const left = announced.filter((project) => !taken.has(project.id)).length;

  return (
    <AppDialog
      open
      onOpenChange={(open) => { if (!open) onClose(); }}
      dismissal="escape-or-outside"
      icon={UserMinus}
      title={`${name} was removed`}
      description="The account is deleted."
      body="fill"
      footer={<Button onClick={onClose}>Close</Button>}
    >
      <div className="flex min-h-0 flex-col gap-2 text-sm">
        <p>{sumOf(takenOver)}</p>
        {takenOver.length > 0 && <ProjectNames projects={takenOver} isNew={(project) => !expected.has(project.id)} />}
        {left > 0 && <p className="text-muted-foreground">{restOf(left)}</p>}
      </div>
    </AppDialog>
  );
}
