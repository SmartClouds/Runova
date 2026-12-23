/** The icons of a board, by the names the shared files use, from the app's own set. */
export {
  AlignLeft,
  Archive,
  ArrowDown,
  ArrowDownAZ,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowRight as MoveRight,
  ArrowsDown as ArrowDownToLine,
  ArrowsUp as ArrowUpToLine,
  ArrowUp,
  Ban,
  Ban as CircleOff,
  Bolt as Zap,
  CalendarDay as CalendarClock,
  CalendarDays,
  CalendarX as CalendarOff,
  ChartSimple as ChartNoAxesColumn,
  ChevronLeft,
  ChevronRight,
  CircleCheck as CircleCheckBig,
  CircleInfo as Info,
  Clock,
  Code as Braces,
  Copy,
  Download,
  Ellipsis as MoreHorizontal,
  ExternalLink,
  ExternalLink as SquareArrowOutUpRight,
  Eye,
  EyeOff,
  FaceSmile as SmilePlus,
  FileCode as FileJson,
  FileText,
  Filter as ListFilter,
  GridLarge as LayoutTemplate,
  GripVertical,
  History,
  ImageIcon as Image,
  ImageIcon as ImageUp,
  Keyboard,
  Link as Link2,
  LinkOff as CloudOff,
  LinkOff as Link2Off,
  ListChecks,
  ListUnordered as PanelRight,
  Lock,
  LogOut,
  MapPin,
  MessageSquare,
  Narrow as ChevronsRightLeft,
  Paperclip,
  Pencil,
  Plug as Unplug,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Search as SearchX,
  Sliders as Settings2,
  Sliders as SlidersHorizontal,
  Spinner as Loader2,
  Staggered as ChartNoAxesGantt,
  Table as Table2,
  Tag,
  ThumbsUp,
  Trash2,
  TriangleAlert,
  Undo as RotateCcw,
  Upload,
  UserMinus,
  UserPlus,
  Users,
  Widen as ChevronsLeftRight,
  X,
} from '@/components/icons';

import { forwardRef } from 'react';
import { BoardColumns, type IconProps } from '@/components/icons';
import { cn } from '@/lib/utils';

/** Columns that hang from the top, as a board's lists do. */
export const SquareKanban = forwardRef<SVGSVGElement, IconProps>(function SquareKanban({
  className,
  ...props
}) {
  return <BoardColumns className={cn('rotate-180', className)} {...props} />;
});

/** A thin tick that can be drawn heavier where it is small. The app's own is a solid glyph. */
export function Check({
  className,
  strokeWidth = 2,
  ...props
}: IconProps & { strokeWidth?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn('size-4', className)}
      {...props}
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

/** An outline until it is given `fill-current`: the app's own star is always filled. */
export function Star({ className, ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn('size-4', className)}
      {...props}
    >
      <path d="M12 2.6 14.9 8.5 21.4 9.4 16.7 14 17.8 20.5 12 17.4 6.2 20.5 7.3 14 2.6 9.4 9.1 8.5Z" />
    </svg>
  );
}
