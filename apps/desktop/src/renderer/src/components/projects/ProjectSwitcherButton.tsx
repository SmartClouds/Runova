import { useState } from 'react';
import { ChevronDown } from '@/components/icons';
import { useProjectSwitcher } from '@/components/projects/ProjectSwitcherColumn';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { ProjectSearchList } from '@/components/workspace/ProjectRail';

/**
 * The small button beside the project's name that opens any other project on the same section.
 * It is there at every width, and it is the only way to switch below `lg`, where the project
 * column has no room.
 */
export function ProjectSwitcherButton(): React.JSX.Element {
  const { projects, currentId, switchTo } = useProjectSwitcher();
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <SimpleTooltip label="Switch project">
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Switch project"
            className="group flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-primary/12 data-[state=open]:text-primary"
          >
            <ChevronDown className="h-3 w-3 transition-transform duration-200 group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
          </button>
        </PopoverTrigger>
      </SimpleTooltip>
      <PopoverContent align="start" className="w-80 p-1">
        <ProjectSearchList
          projects={projects}
          selectedId={currentId}
          placeholder="Switch project…"
          onPick={(project) => {
            setOpen(false);
            switchTo(project);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
