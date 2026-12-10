// Fork addition (Plans). Horizontal stage lanes for Claude Code markdown plan files.

import { Fragment } from "react";
import type { PlanStage, PlanStageItem, PlanStepStatus } from "../../lib/plans/plans-types";
import { PlanDoneCircle, PlanMiniBar } from "./PlanGlyphs";

export interface PlanLanesProps {
	stages: PlanStage[];
	selectedIndex?: number | null;
	onSelectItem?: (item: PlanStageItem) => void;
}

export function PlanLanes({ stages, selectedIndex, onSelectItem }: PlanLanesProps) {
	if (stages.length === 0) return null;

	return (
		<div className="plans-lanes" data-testid="plan-lanes">
			{stages.map((stage, stageIdx) => {
				const miniStates: PlanStepStatus[] = stage.items.map((it) => (it.checked ? "completed" : "pending"));
				return (
					<Fragment key={`${stage.title}-${stageIdx}`}>
						{stageIdx > 0 ? <div className="plans-lane-divider" aria-hidden="true" /> : null}
						<div className="plans-lane" data-testid={`plan-lane-${stageIdx}`}>
							<div className="plans-lane-title">{stage.title}</div>
							<div className="plans-lane-sub">{stage.subtitle ?? ""}</div>
							<div className="plans-num mb-2 mt-1 flex items-center gap-1.5 text-[11px]" style={{ color: "var(--plans-text-faint)" }}>
								<PlanMiniBar states={miniStates} className="!mt-0 flex-1" />
								<span>
									{stage.done}/{stage.total}
								</span>
							</div>
							<div className="flex flex-col gap-0.5">
								{stage.items.map((item) => {
									const isSelected = selectedIndex === item.index;
									return (
										<button
											key={item.index}
											type="button"
											className="plans-lane-item"
											data-testid={`plan-lane-item-${item.index}`}
											data-checked={item.checked ? "true" : undefined}
											data-next={item.next ? "true" : undefined}
											data-selected={isSelected ? "true" : undefined}
											onClick={() => onSelectItem?.(item)}
										>
											<span className="shrink-0 pt-[1px]" aria-hidden="true">
												{item.checked ? (
													<PlanDoneCircle size="sm" />
												) : item.next ? (
													<span className="plans-next-ring" />
												) : (
													<span className="plans-pending-ring" data-size="sm" />
												)}
											</span>
											<span className="plans-lane-item-text">{item.text}</span>
										</button>
									);
								})}
							</div>
						</div>
					</Fragment>
				);
			})}
		</div>
	);
}
