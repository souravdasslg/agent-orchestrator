// Fork addition (Specs): the New feature dialog.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";

export interface NewSpecInput {
	title: string;
	area: string;
	why: string;
	requirement: string;
}

const EMPTY: NewSpecInput = { title: "", area: "general", why: "", requirement: "" };

export function SpecNewDialog({
	open,
	busy,
	onOpenChange,
	onCreate,
}: {
	open: boolean;
	busy: boolean;
	onOpenChange: (open: boolean) => void;
	onCreate: (input: NewSpecInput) => void;
}) {
	const { t } = useTranslation();
	const [draft, setDraft] = useState(EMPTY);
	useEffect(() => {
		if (open) setDraft(EMPTY);
	}, [open]);
	const field = (key: keyof NewSpecInput, label: string, placeholder: string, id: string = key) => (
		<div className="flex flex-col gap-1">
			<label htmlFor={`spec-new-${id}`} className="text-xs font-medium text-foreground">
				{label}
			</label>
			<Input
				id={`spec-new-${id}`}
				value={draft[key]}
				onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
				placeholder={placeholder}
				data-testid={`specs-new-${id}`}
			/>
		</div>
	);
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent showCloseButton={false} className="max-w-md" data-testid="specs-new-dialog">
				<DialogHeader>
					<DialogTitle>{t("specs.newDialog.title")}</DialogTitle>
					<DialogDescription>{t("specs.newDialog.description")}</DialogDescription>
				</DialogHeader>
				<div className="flex flex-col gap-3 py-2">
					{field("title", t("specs.newDialog.titleLabel"), t("specs.newDialog.titlePlaceholder"))}
					{field("area", t("specs.newDialog.areaLabel"), t("specs.newDialog.areaPlaceholder"))}
					{field("why", t("specs.newDialog.whyLabel"), t("specs.newDialog.whyPlaceholder"))}
					{field("requirement", t("specs.newDialog.reqLabel"), t("specs.newDialog.reqPlaceholder"), "req")}
				</div>
				<DialogFooter>
					<Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
						{t("common.cancel")}
					</Button>
					<Button type="button" variant="primary" disabled={busy || !draft.title.trim()} data-testid="specs-new-submit" onClick={() => onCreate(draft)}>
						{t("specs.newDialog.create")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
