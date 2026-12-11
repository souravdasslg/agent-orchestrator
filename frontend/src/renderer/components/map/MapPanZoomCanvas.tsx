// Fork addition (Map): free pan and zoom viewport for 2D map views.
// Supports mouse drag panning, trackpad/wheel panning, Ctrl/Cmd+wheel zooming
// around the cursor, and floating zoom/reset controls while keeping overlays
// and the status footer fixed to the viewport.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

const MIN_ZOOM = 0.35;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 1.2;

function clampZoom(z: number): number {
	return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(z * 1000) / 1000));
}

export interface MapPanZoomCanvasProps {
	testId: string;
	contentWidth: number;
	contentHeight: number;
	fullWidth?: boolean;
	children: ReactNode;
	/** Fixed viewport chrome (refresh pill, grouped banner, status footer) outside the pan layer. */
	overlay?: ReactNode;
}

export function MapPanZoomCanvas({
	testId,
	contentWidth,
	contentHeight,
	fullWidth = false,
	children,
	overlay,
}: MapPanZoomCanvasProps) {
	const { t } = useTranslation();
	const viewportRef = useRef<HTMLDivElement | null>(null);
	const [view, setView] = useState({ x: 0, y: 0, scale: 1 });
	const [dragging, setDragging] = useState(false);
	const dragRef = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number } | null>(null);

	const applyZoomAround = useCallback((nextScaleRaw: number, clientX?: number, clientY?: number) => {
		setView((prev) => {
			const nextScale = clampZoom(nextScaleRaw);
			if (nextScale === prev.scale) return prev;
			const rect = viewportRef.current?.getBoundingClientRect();
			const cx = clientX !== undefined && rect ? clientX - rect.left : (rect?.width ?? contentWidth) / 2;
			const cy = clientY !== undefined && rect ? clientY - rect.top : (rect?.height ?? contentHeight) / 2;
			const ratio = nextScale / prev.scale;
			return {
				x: Math.round(cx - (cx - prev.x) * ratio),
				y: Math.round(cy - (cy - prev.y) * ratio),
				scale: nextScale,
			};
		});
	}, [contentHeight, contentWidth]);

	// Attach a non-passive wheel listener so preventDefault works cleanly in Chrome
	// for both trackpad pan and pinch/Ctrl+wheel zoom.
	useEffect(() => {
		const el = viewportRef.current;
		if (!el) return;
		const onWheel = (e: WheelEvent) => {
			// Allow inner scrollable containers (like package grids) to scroll vertically when not zooming.
			const target = e.target as HTMLElement | null;
			if (!e.ctrlKey && !e.metaKey && target?.closest("[data-map-scrollable='true']")) {
				return;
			}
			e.preventDefault();
			if (e.ctrlKey || e.metaKey) {
				const factor = Math.exp(-e.deltaY * 0.0025);
				setView((prev) => {
					const nextScale = clampZoom(prev.scale * factor);
					if (nextScale === prev.scale) return prev;
					const rect = el.getBoundingClientRect();
					const cx = e.clientX - rect.left;
					const cy = e.clientY - rect.top;
					const ratio = nextScale / prev.scale;
					return {
						x: Math.round(cx - (cx - prev.x) * ratio),
						y: Math.round(cy - (cy - prev.y) * ratio),
						scale: nextScale,
					};
				});
				return;
			}
			const dx = e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX;
			const dy = e.shiftKey && e.deltaX === 0 ? 0 : e.deltaY;
			setView((prev) => ({
				...prev,
				x: Math.round(prev.x - dx),
				y: Math.round(prev.y - dy),
			}));
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		return () => el.removeEventListener("wheel", onWheel);
	}, []);

	const resetView = useCallback(() => {
		setView({ x: 0, y: 0, scale: 1 });
	}, []);

	const fitToView = useCallback(() => {
		const rect = viewportRef.current?.getBoundingClientRect();
		if (!rect || rect.width <= 0 || rect.height <= 40 || contentWidth <= 0 || contentHeight <= 0) {
			resetView();
			return;
		}
		const availW = Math.max(200, rect.width - 16);
		const availH = Math.max(200, rect.height - 46);
		const scale = clampZoom(Math.min(1, availW / contentWidth, availH / contentHeight));
		setView({ x: 0, y: 0, scale });
	}, [contentHeight, contentWidth, resetView]);

	return (
		<div
			ref={viewportRef}
			className={`map-canvas${fullWidth ? " full-width" : ""}${dragging ? " dragging" : ""}`}
			data-testid={testId}
			onPointerDown={(e) => {
				if (e.button !== 0 && e.button !== 1) return;
				const target = e.target as HTMLElement | null;
				if (target?.closest("button, input, a, [data-map-no-pan='true']")) return;
				dragRef.current = {
					pointerId: e.pointerId,
					startX: e.clientX,
					startY: e.clientY,
					originX: view.x,
					originY: view.y,
				};
				setDragging(true);
				try {
					e.currentTarget.setPointerCapture?.(e.pointerId);
				} catch {
					// Ignore synthetic events without active pointer ids in unit tests.
				}
			}}
			onPointerMove={(e) => {
				const drag = dragRef.current;
				if (!drag || drag.pointerId !== e.pointerId) return;
				const dx = e.clientX - drag.startX;
				const dy = e.clientY - drag.startY;
				setView((prev) => ({
					...prev,
					x: Math.round(drag.originX + dx),
					y: Math.round(drag.originY + dy),
				}));
			}}
			onPointerUp={(e) => {
				const drag = dragRef.current;
				if (!drag || drag.pointerId !== e.pointerId) return;
				dragRef.current = null;
				setDragging(false);
				try {
					e.currentTarget.releasePointerCapture?.(e.pointerId);
				} catch {
					// Ignore synthetic events without capture.
				}
			}}
			onPointerCancel={() => {
				dragRef.current = null;
				setDragging(false);
			}}
		>
			<div
				className="map-pan-layer"
				data-testid="map-pan-layer"
				data-pan-x={String(view.x)}
				data-pan-y={String(view.y)}
				data-zoom={String(view.scale)}
				style={{
					width: contentWidth,
					height: contentHeight,
					transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`,
					transformOrigin: "0 0",
				}}
			>
				{children}
			</div>

			<div className="map-zoom-controls" data-testid="map-zoom-controls" data-map-no-pan="true">
				<button
					type="button"
					className="map-zoom-btn"
					data-testid="map-zoom-out"
					aria-label={t("map.zoom.out", "Zoom out")}
					onClick={() => applyZoomAround(view.scale / ZOOM_STEP)}
				>
					−
				</button>
				<button
					type="button"
					className="map-zoom-btn map-zoom-pct map-num"
					data-testid="map-zoom-reset"
					aria-label={t("map.zoom.reset", "Reset view")}
					onClick={resetView}
				>
					{Math.round(view.scale * 100)}%
				</button>
				<button
					type="button"
					className="map-zoom-btn"
					data-testid="map-zoom-in"
					aria-label={t("map.zoom.in", "Zoom in")}
					onClick={() => applyZoomAround(view.scale * ZOOM_STEP)}
				>
					+
				</button>
				<button
					type="button"
					className="map-zoom-btn map-zoom-fit"
					data-testid="map-zoom-fit"
					aria-label={t("map.zoom.fit", "Fit to view")}
					onClick={fitToView}
				>
					{t("map.zoom.fitShort", "Fit")}
				</button>
			</div>

			{overlay}
		</div>
	);
}
