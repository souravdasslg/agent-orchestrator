// Fork addition (Shell). Tuned-stroke Lucide 1.17 icons re-exported through
// components/app-icons.tsx so the shell redesign, Crew page, and Studio use
// crisp 1.5px@16 / 1.4px@14 / 1.3px@12-13 strokes matching the approved mocks.

import {
	Archive as LucideArchive,
	ArrowUp as LucideArrowUp,
	AtSign as LucideAtSign,
	Bot as LucideBot,
	Bug as LucideBug,
	CalendarSync as LucideCalendarSync,
	Check as LucideCheck,
	ChevronDown as LucideChevronDown,
	CircleAlert as LucideCircleAlert,
	CircleCheck as LucideCircleCheck,
	CircleStop as LucideCircleStop,
	CircleX as LucideCircleX,
	Clapperboard as LucideClapperboard,
	Code as LucideCode,
	Copy as LucideCopy,
	CornerDownLeft as LucideCornerDownLeft,
	Download as LucideDownload,
	Ellipsis as LucideEllipsis,
	EllipsisVertical as LucideEllipsisVertical,
	Eye as LucideEye,
	FileCode2 as LucideFileCode2,
	FileDown as LucideFileDown,
	FilePen as LucideFilePen,
	FilePlus as LucideFilePlus,
	FileText as LucideFileText,
	Folder as LucideFolder,
	FolderGit2 as LucideFolderGit2,
	FolderOpen as LucideFolderOpen,
	Folders as LucideFolders,
	GitBranch as LucideGitBranch,
	GitCompare as LucideGitCompare,
	GitFork as LucideGitFork,
	GitPullRequest as LucideGitPullRequest,
	Globe as LucideGlobe,
	GripVertical as LucideGripVertical,
	HardDriveDownload as LucideHardDriveDownload,
	House as LucideHouse,
	Layers2 as LucideLayers2,
	LayoutList as LucideLayoutList,
	Link as LucideLink,
	ListChecks as LucideListChecks,
	LoaderCircle as LucideLoaderCircle,
	LogOut as LucideLogOut,
	MessageCircleQuestionMark as LucideMessageCircleQuestionMark,
	MessageSquare as LucideMessageSquare,
	MessageSquarePlus as LucideMessageSquarePlus,
	MessagesSquare as LucideMessagesSquare,
	PanelBottomClose as LucidePanelBottomClose,
	PanelLeft as LucidePanelLeft,
	PanelRight as LucidePanelRight,
	Pencil as LucidePencil,
	PenTool as LucidePenTool,
	PictureInPicture2 as LucidePictureInPicture2,
	Pin as LucidePin,
	Plus as LucidePlus,
	Search as LucideSearch,
	Settings as LucideSettings,
	Settings2 as LucideSettings2,
	Shapes as LucideShapes,
	SquareArrowOutUpRight as LucideSquareArrowOutUpRight,
	SquareKanban as LucideSquareKanban,
	SquarePen as LucideSquarePen,
	Star as LucideStar,
	Terminal as LucideTerminal,
	Trash2 as LucideTrash2,
	Users as LucideUsers,
	X as LucideX,
	type LucideIcon,
} from "lucide-react";
import { forwardRef, type ForwardRefExoticComponent, type RefAttributes, type SVGProps } from "react";
import { cn } from "../../lib/utils";

type ShellIconProps = Omit<SVGProps<SVGSVGElement>, "ref"> & {
	size?: number | string;
	strokeWidth?: number | string;
	absoluteStrokeWidth?: boolean;
};

export type ShellIconComponent = ForwardRefExoticComponent<ShellIconProps & RefAttributes<SVGSVGElement>>;

/** Lucide viewBox stroke width so drawn strokes measure 1.5px at >=16px, 1.4px at >=14px, 1.3px below 14px. */
export function tunedStrokeWidth(size = 16): number {
	const px = size >= 16 ? 1.5 : size >= 14 ? 1.4 : 1.3;
	return Number(((px * 24) / size).toFixed(3));
}

function tunedLucide(Icon: LucideIcon, name: string, defaultSize = 16): ShellIconComponent {
	const Wrapped = forwardRef<SVGSVGElement, ShellIconProps>(({ className, size, strokeWidth, ...rest }, ref) => {
		const numericSize = typeof size === "number" ? size : typeof size === "string" ? Number.parseFloat(size) || defaultSize : defaultSize;
		const resolvedStroke = strokeWidth !== undefined ? strokeWidth : tunedStrokeWidth(numericSize);
		return (
			<Icon
				aria-hidden={rest["aria-label"] ? undefined : true}
				{...rest}
				size={size ?? defaultSize}
				strokeWidth={resolvedStroke}
				className={cn("icon", `icon-${name}`, className)}
				ref={ref}
			/>
		);
	});
	Wrapped.displayName = `ShellIcon(${name})`;
	return Wrapped;
}

// Missing icons added to app-icons.tsx via re-export:
export const CalendarSync = tunedLucide(LucideCalendarSync, "calendar-sync");
export const Clapperboard = tunedLucide(LucideClapperboard, "clapperboard");
export const Code = tunedLucide(LucideCode, "code");
export const FileDown = tunedLucide(LucideFileDown, "file-down");
export const GitCompare = tunedLucide(LucideGitCompare, "git-compare");
export const Layers2 = tunedLucide(LucideLayers2, "layers-2");
export const LayoutList = tunedLucide(LucideLayoutList, "layout-list");
export const MessageCircleQuestionMark = tunedLucide(LucideMessageCircleQuestionMark, "message-circle-question-mark");
export const PanelBottomClose = tunedLucide(LucidePanelBottomClose, "panel-bottom-close");
export const PenTool = tunedLucide(LucidePenTool, "pen-tool");
export const PictureInPicture2 = tunedLucide(LucidePictureInPicture2, "picture-in-picture-2");
export const Shapes = tunedLucide(LucideShapes, "shapes");
export const SquareKanban = tunedLucide(LucideSquareKanban, "square-kanban");

// Tuned Lucide icon set for the redesigned shell, crew screens, and Studio workspace.
export const ShellIcons = {
	Archive: tunedLucide(LucideArchive, "archive", 14),
	ArrowUp: tunedLucide(LucideArrowUp, "arrow-up", 14),
	AtSign: tunedLucide(LucideAtSign, "at-sign", 14),
	Bot: tunedLucide(LucideBot, "bot", 14),
	Bug: tunedLucide(LucideBug, "bug", 15),
	CalendarSync,
	Check: tunedLucide(LucideCheck, "check", 13),
	ChevronDown: tunedLucide(LucideChevronDown, "chevron-down", 13),
	CircleAlert: tunedLucide(LucideCircleAlert, "circle-alert", 13),
	CircleCheck: tunedLucide(LucideCircleCheck, "circle-check", 14),
	CircleStop: tunedLucide(LucideCircleStop, "circle-stop", 14),
	CircleX: tunedLucide(LucideCircleX, "circle-x", 14),
	Clapperboard,
	Code,
	Copy: tunedLucide(LucideCopy, "copy", 14),
	CornerDownLeft: tunedLucide(LucideCornerDownLeft, "corner-down-left", 12),
	Download: tunedLucide(LucideDownload, "download", 13),
	Ellipsis: tunedLucide(LucideEllipsis, "ellipsis", 14),
	EllipsisVertical: tunedLucide(LucideEllipsisVertical, "ellipsis-vertical", 14),
	Eye: tunedLucide(LucideEye, "eye", 12),
	FileCode2: tunedLucide(LucideFileCode2, "file-code-2", 15),
	FileDown,
	FilePen: tunedLucide(LucideFilePen, "file-pen", 13),
	FilePlus: tunedLucide(LucideFilePlus, "file-plus", 13),
	FileText: tunedLucide(LucideFileText, "file-text", 15),
	Folder: tunedLucide(LucideFolder, "folder", 14),
	FolderGit2: tunedLucide(LucideFolderGit2, "folder-git-2", 16),
	FolderOpen: tunedLucide(LucideFolderOpen, "folder-open", 16),
	Folders: tunedLucide(LucideFolders, "folders", 16),
	GitBranch: tunedLucide(LucideGitBranch, "git-branch", 13),
	GitCompare,
	GitFork: tunedLucide(LucideGitFork, "git-fork", 16),
	GitPullRequest: tunedLucide(LucideGitPullRequest, "git-pull-request", 14),
	Globe: tunedLucide(LucideGlobe, "globe", 14),
	GripVertical: tunedLucide(LucideGripVertical, "grip-vertical", 14),
	HardDriveDownload: tunedLucide(LucideHardDriveDownload, "hard-drive-download", 13),
	House: tunedLucide(LucideHouse, "house", 16),
	Layers2,
	LayoutList,
	Link: tunedLucide(LucideLink, "link", 15),
	ListChecks: tunedLucide(LucideListChecks, "list-checks", 13),
	LoaderCircle: tunedLucide(LucideLoaderCircle, "loader-circle", 13),
	LogOut: tunedLucide(LucideLogOut, "log-out", 14),
	MessageCircleQuestionMark,
	MessageSquare: tunedLucide(LucideMessageSquare, "message-square", 13),
	MessageSquarePlus: tunedLucide(LucideMessageSquarePlus, "message-square-plus", 16),
	MessagesSquare: tunedLucide(LucideMessagesSquare, "messages-square", 14),
	PanelBottomClose,
	PanelLeft: tunedLucide(LucidePanelLeft, "panel-left", 16),
	PanelRight: tunedLucide(LucidePanelRight, "panel-right", 16),
	Pencil: tunedLucide(LucidePencil, "pencil", 12),
	PenTool,
	PictureInPicture2,
	Pin: tunedLucide(LucidePin, "pin", 14),
	Plus: tunedLucide(LucidePlus, "plus", 14),
	Search: tunedLucide(LucideSearch, "search", 16),
	Settings: tunedLucide(LucideSettings, "settings", 16),
	Settings2: tunedLucide(LucideSettings2, "settings-2", 13),
	Shapes,
	SquareArrowOutUpRight: tunedLucide(LucideSquareArrowOutUpRight, "square-arrow-out-up-right", 14),
	SquareKanban,
	SquarePen: tunedLucide(LucideSquarePen, "square-pen", 14),
	Star: tunedLucide(LucideStar, "star", 12),
	Terminal: tunedLucide(LucideTerminal, "terminal", 13),
	Trash2: tunedLucide(LucideTrash2, "trash-2", 14),
	Users: tunedLucide(LucideUsers, "users", 14),
	X: tunedLucide(LucideX, "x", 16),
} as const;
