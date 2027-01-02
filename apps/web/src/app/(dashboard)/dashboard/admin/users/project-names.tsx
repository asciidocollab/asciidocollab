import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { NamedProject } from "@/lib/api";

/** Says how many projects there are. */
export const countOfProjects = (count: number) => `${count.toLocaleString("en-US")} ${count === 1 ? "project" : "projects"}`;

interface ProjectNamesProperties {
  /** The projects, in any order. */
  projects: readonly NamedProject[];
  // Says which projects get the mark "Not on the first list".
  isNew?: (project: NamedProject) => boolean;
}

/** The names of projects from A to Z, in a list that scrolls by itself: there can be many of them. */
export function ProjectNames({ projects, isNew }: ProjectNamesProperties) {
  const sorted = projects.toSorted((a, b) => a.name.localeCompare(b.name));
  return (
    <ScrollArea role="region" aria-label="Projects" tabIndex={0} className="max-h-60 rounded-md border px-3 py-2">
      <ul className="space-y-1">
        {sorted.map((project) => (
          <li key={project.id} className="break-words">
            {project.name}
            {isNew?.(project) && <Badge variant="secondary" className="ml-2">Not on the first list</Badge>}
          </li>
        ))}
      </ul>
    </ScrollArea>
  );
}
