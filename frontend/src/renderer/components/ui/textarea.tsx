import * as React from "react";
import { cn } from "../../lib/utils";

type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
	/** `compact` is as tall as its `rows`, for a message box beside its Send button. */
	size?: "default" | "compact";
};

/** A multi-line field styled like Input. */
export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
	({ className, size = "default", ...props }, ref) => (
		<textarea
			data-slot="textarea"
			className={cn(
				"w-full min-w-0 rounded-(--radius-control) border border-transparent bg-input/50 px-3 py-2 text-foreground transition-[color,box-shadow,background-color] outline-none placeholder:text-muted-foreground focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50",
				size === "compact" ? "min-h-9 resize-none text-control" : "min-h-20 resize-y text-sm",
				className,
			)}
			ref={ref}
			{...props}
		/>
	),
);

Textarea.displayName = "Textarea";
