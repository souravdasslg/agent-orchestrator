// Fork addition (Crew). Who wrote a message in the crew room, and its number there.
import { cn } from "../../lib/utils";
import { Pressable } from "../ui/pressable";

const NAME_CLASS = "truncate text-control font-medium text-foreground";

export function CrewAuthorName({ name, sequence, onSelect }: { name: string; sequence: number; onSelect?: () => void }) {
	return (
		<>
			{onSelect ? (
				<Pressable onClick={onSelect} className={cn(NAME_CLASS, "rounded-xs hover:underline focus-visible:ring-2 focus-visible:ring-ring")}>
					{name}
				</Pressable>
			) : (
				<span className={NAME_CLASS}>{name}</span>
			)}
			<span className="shrink-0 font-mono text-caption text-passive">#{sequence}</span>
		</>
	);
}
