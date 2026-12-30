// Fork addition (Crew). The lift: every project has a floor of its own.
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { Pressable } from "../ui/pressable";

export function StudioLift({ open, onOpenChange, projects, projectId, onGo }: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	projects: readonly { id: string; name: string }[];
	projectId: string;
	onGo: (projectId: string) => void;
}) {
	const { t } = useTranslation();
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-w-sm" data-testid="studio-lift">
				<DialogHeader>
					<DialogTitle>{t("studio.lift.title")}</DialogTitle>
					<DialogDescription>{t("studio.lift.body")}</DialogDescription>
				</DialogHeader>
				<ul className="studio-floors">
					{projects.map(({ id, name }) => {
						const here = id === projectId;
						return (
							<li key={id}>
								<Pressable className="studio-floor text-sm" aria-current={here || undefined} onClick={() => (here ? onOpenChange(false) : onGo(id))}>
									<span className="min-w-0 flex-1 truncate font-medium">{name}</span>
									{here ? <span className="text-xs text-muted-foreground">{t("studio.lift.here")}</span> : null}
								</Pressable>
							</li>
						);
					})}
				</ul>
			</DialogContent>
		</Dialog>
	);
}
