import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "react-toastify";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
    faArrowUpRightFromSquare,
    faCheck,
    faDrawPolygon,
    faDroplet,
    faMagnifyingGlassMinus,
    faMagnifyingGlassPlus,
    faPen,
    faRotateLeft,
    faTrash,
    faXmark,
} from "@fortawesome/free-solid-svg-icons";
import { FloorPlan, FloorPlanRoom, RoomPoint } from "../types/FloorPlan";
import { Plant } from "../types/Plant";
import { usePanZoom } from "../hooks/usePanZoom";
import { useModalA11y } from "../hooks/useModalA11y";
import { placePlant, unplacePlant, updateRoom } from "../services/FloorPlanService";
import { describeRoom, nextRoomColor, roomAt, roomColor, roomLabelPoint, svgPoints } from "../services/floorPlanRooms";
import { RoomFormSheet, RoomInfoSheet } from "./FloorPlanRoomSheet";
import { useTemperatureUnit } from "../hooks/useUiPreferences";
import { extractErrorMessage } from "../services/apiClient";
import { clusterPoints } from "../services/floorPlanClusters";
import {
    formatLastWateredShort,
    formatWateringDue,
    getWateringStatus,
    wateringBadgeVariant,
} from "../services/wateringSchedule";
import "../styles/floorPlan.css";

type MarkerStatus = "due" | "soon" | "ok" | "none";

const LONG_PRESS_MS = 350;
const DRAG_SLOP_PX = 8;
const MAX_SCALE = 5;
const MARKER_RANK: Record<MarkerStatus, number> = { due: 0, soon: 1, ok: 2, none: 3 };

interface FloorPlanViewProps {
    plans: FloorPlan[];
    // Plants that pass the page filters — these get markers.
    plants: Plant[];
    // Every plant, for the placement tray and lookups.
    allPlants: Plant[];
    timezone: string;
    canEdit: boolean;
    canManage: boolean;
    selectedPlanId: number | null;
    onSelectPlan: (planId: number) => void;
    onPlansChange: (plans: FloorPlan[]) => void;
    onWater: (plantIds: number[]) => Promise<void>;
    // Opened from a plant page: start placing / highlight this plant.
    placePlantId?: number | null;
    focusPlantId?: number | null;
}

const latestThumb = (plant: Plant): string | null => {
    const latest = [...(plant.images || [])].sort(
        (a, b) => new Date(b.uploaded_at).getTime() - new Date(a.uploaded_at).getTime(),
    )[0];
    return latest ? `/api/uploads/${latest.image_path}?size=thumb` : null;
};

export default function FloorPlanView({
    plans,
    plants,
    allPlants,
    timezone,
    canEdit,
    canManage,
    selectedPlanId,
    onSelectPlan,
    onPlansChange,
    onWater,
    placePlantId = null,
    focusPlantId = null,
}: FloorPlanViewProps) {
    const plan = plans.find((p) => p.id === selectedPlanId) ?? plans[0] ?? null;
    const viewportRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const { state: view, zoomAt, zoomBy, reset, wasGesture, releasePointer, handlers } = usePanZoom(
        viewportRef,
        MAX_SCALE,
    );
    const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
    const temperatureUnit = useTemperatureUnit();

    const [editMode, setEditMode] = useState(Boolean(placePlantId) && canEdit);
    const [placingPlantId, setPlacingPlantId] = useState<number | null>(canEdit ? placePlantId : null);
    const [sheetPlantId, setSheetPlantId] = useState<number | null>(focusPlantId);
    const [trayFilter, setTrayFilter] = useState("");
    const [drag, setDrag] = useState<{ plantId: number; x: number; y: number } | null>(null);
    const [watering, setWatering] = useState(false);
    // Edit mode works on plants (place / move) or on rooms (draw / edit).
    const [editTarget, setEditTarget] = useState<"plants" | "rooms">("plants");
    // Corners tapped so far; roomId is set when an existing room is redrawn.
    const [draft, setDraft] = useState<{ roomId: number | null; points: RoomPoint[] } | null>(null);
    const [roomForm, setRoomForm] = useState<{ roomId: number | null; points: RoomPoint[] | null } | null>(null);
    const [infoRoomId, setInfoRoomId] = useState<number | null>(null);
    const longPress = useRef<{ timer: number; pointerId: number; start: { x: number; y: number } } | null>(null);

    const closeSheet = useCallback(() => setSheetPlantId(null), []);
    const { modalRef } = useModalA11y({ isOpen: sheetPlantId !== null, onClose: closeSheet });

    useEffect(() => reset(), [plan?.id, reset]);
    // A room drawing or sheet belongs to one plan: drop it when another plan is shown.
    const [roomsPlanId, setRoomsPlanId] = useState(plan?.id);
    if (roomsPlanId !== plan?.id) {
        setRoomsPlanId(plan?.id);
        setDraft(null);
        setRoomForm(null);
        setInfoRoomId(null);
    }

    useEffect(() => {
        const el = viewportRef.current;
        if (!el || typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(([entry]) =>
            setViewportSize({ width: entry.contentRect.width, height: entry.contentRect.height }),
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, [plan?.id]);

    const plantsById = useMemo(() => new Map(allPlants.map((p) => [p.id, p])), [allPlants]);
    const visibleIds = useMemo(() => new Set(plants.map((p) => p.id)), [plants]);
    const placedIds = useMemo(() => new Set(plans.flatMap((p) => p.placements.map((pl) => pl.plant_id))), [plans]);

    const markers = useMemo(
        () =>
            (plan?.placements ?? [])
                .filter((pl) => visibleIds.has(pl.plant_id) || pl.plant_id === focusPlantId)
                .map((pl) => {
                    const plant = plantsById.get(pl.plant_id);
                    if (!plant) return null;
                    const status = getWateringStatus(plant, timezone);
                    const variant: MarkerStatus = status ? wateringBadgeVariant(status) : "none";
                    return { placement: pl, plant, status, variant };
                })
                .filter((m): m is NonNullable<typeof m> => m !== null),
        [plan, visibleIds, plantsById, timezone, focusPlantId],
    );

    const dueOnPlan = markers.filter((m) => m.status?.needsWater).map((m) => m.plant.id);

    // Markers keep their screen size while zooming; on a phone-sized plan they shrink.
    const markerSize = viewportSize.width
        ? Math.round(Math.min(44, Math.max(28, viewportSize.width * 0.085)))
        : 44;
    // Markers that would overlap on screen are shown as one group; tapping it zooms in.
    // Not while editing (every marker must be draggable) or at full zoom.
    const clustering = !editMode && !drag && viewportSize.width > 0 && view.scale < MAX_SCALE;
    const markersById = new Map(markers.map((m) => [m.plant.id, m]));
    const groups = clustering
        ? clusterPoints(
              markers
                  .filter((m) => m.plant.id !== focusPlantId)
                  .map((m) => ({
                      id: m.plant.id,
                      x: m.placement.x * viewportSize.width * view.scale + view.x,
                      y: m.placement.y * viewportSize.height * view.scale + view.y,
                      rank: MARKER_RANK[m.variant],
                  })),
              markerSize * 0.9,
          )
              .map((ids) => ids.map((id) => markersById.get(id)!))
              .concat(markers.filter((m) => m.plant.id === focusPlantId).map((m) => [m]))
        : markers.map((m) => [m]);

    const zoomToward = (x: number, y: number) => {
        const rect = viewportRef.current?.getBoundingClientRect();
        if (!rect) return;
        zoomAt(
            rect.left + x * viewportSize.width * view.scale + view.x,
            rect.top + y * viewportSize.height * view.scale + view.y,
            view.scale * 2.5,
        );
    };
    const trayPlants = allPlants.filter(
        (p) =>
            !p.is_archived &&
            !placedIds.has(p.id) &&
            (!trayFilter || p.name.toLowerCase().includes(trayFilter.toLowerCase())),
    );

    const setPlacement = (plantId: number, x: number, y: number | null) => {
        onPlansChange(
            plans.map((p) => {
                const others = p.placements.filter((pl) => pl.plant_id !== plantId);
                return p.id === plan?.id && y !== null
                    ? { ...p, placements: [...others, { plant_id: plantId, x, y }] }
                    : { ...p, placements: others };
            }),
        );
    };

    const pointToPlan = (clientX: number, clientY: number) => {
        const rect = contentRef.current?.getBoundingClientRect();
        if (!rect) return null;
        return {
            x: Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)),
            y: Math.min(1, Math.max(0, (clientY - rect.top) / rect.height)),
        };
    };

    const savePlacement = async (plantId: number, x: number, y: number) => {
        if (!plan) return;
        const previous = plans;
        setPlacement(plantId, x, y);
        try {
            await placePlant(plan.id, plantId, x, y);
        } catch (error) {
            onPlansChange(previous);
            toast.error(extractErrorMessage(error, "Could not save the position."));
        }
    };

    const handlePlanClick = (e: React.MouseEvent) => {
        if (wasGesture() || !editMode) return;
        if (draft) {
            const corner = pointToPlan(e.clientX, e.clientY);
            if (corner) setDraft({ ...draft, points: [...draft.points, [corner.x, corner.y]] });
            return;
        }
        if (placingPlantId === null) return;
        const point = pointToPlan(e.clientX, e.clientY);
        if (!point) return;
        const plantId = placingPlantId;
        setPlacingPlantId(null);
        savePlacement(plantId, point.x, point.y);
    };

    const handleRemove = async (plantId: number) => {
        const previous = plans;
        setPlacement(plantId, 0, null);
        setSheetPlantId(null);
        try {
            await unplacePlant(plantId);
        } catch (error) {
            onPlansChange(previous);
            toast.error(extractErrorMessage(error, "Could not remove the plant from the plan."));
        }
    };

    const handleWater = async (plantIds: number[]) => {
        setWatering(true);
        try {
            await onWater(plantIds);
        } finally {
            setWatering(false);
        }
    };

    // Edit mode: long-press a marker, then drag it. A quick move is a pan instead.
    const onMarkerPointerDown = (e: React.PointerEvent<HTMLButtonElement>, plantId: number) => {
        if (!editMode || editTarget !== "plants") return;
        const target = e.currentTarget;
        const pointerId = e.pointerId;
        const timer = window.setTimeout(() => {
            longPress.current = null;
            releasePointer(pointerId);
            target.setPointerCapture?.(pointerId);
            navigator.vibrate?.(10);
            const pl = plan?.placements.find((p) => p.plant_id === plantId);
            if (pl) setDrag({ plantId, x: pl.x, y: pl.y });
        }, LONG_PRESS_MS);
        longPress.current = { timer, pointerId, start: { x: e.clientX, y: e.clientY } };
    };

    const onMarkerPointerMove = (e: React.PointerEvent) => {
        const pending = longPress.current;
        if (pending && Math.hypot(e.clientX - pending.start.x, e.clientY - pending.start.y) > DRAG_SLOP_PX) {
            window.clearTimeout(pending.timer);
            longPress.current = null;
        }
        if (drag) {
            e.stopPropagation();
            const point = pointToPlan(e.clientX, e.clientY);
            if (point) setDrag({ ...drag, ...point });
        }
    };

    const onMarkerPointerUp = (e: React.PointerEvent) => {
        if (longPress.current) {
            window.clearTimeout(longPress.current.timer);
            longPress.current = null;
        }
        if (drag) {
            e.stopPropagation();
            savePlacement(drag.plantId, drag.x, drag.y);
            setDrag(null);
        }
    };

    if (!plan) {
        return (
            <div className="floor-plan-empty">
                <p>No floor plans yet.</p>
                {canManage && (
                    <p>
                        Upload one under <Link to="/manage?section=floorplans">Manage → Floor plans</Link>.
                    </p>
                )}
            </div>
        );
    }

    const replaceRooms = (rooms: FloorPlanRoom[]) =>
        onPlansChange(plans.map((p) => (p.id === plan.id ? { ...p, rooms } : p)));

    const handleRoomSaved = (room: FloorPlanRoom) => {
        const exists = plan.rooms.some((r) => r.id === room.id);
        replaceRooms(exists ? plan.rooms.map((r) => (r.id === room.id ? room : r)) : [...plan.rooms, room]);
        setRoomForm(null);
    };

    const handleRoomDeleted = (roomId: number) => {
        replaceRooms(plan.rooms.filter((r) => r.id !== roomId));
        setRoomForm(null);
    };

    const finishDraft = async () => {
        if (!draft || draft.points.length < 3) return;
        const { roomId, points } = draft;
        setDraft(null);
        if (roomId === null) {
            setRoomForm({ roomId: null, points });
            return;
        }
        const previous = plans;
        replaceRooms(plan.rooms.map((r) => (r.id === roomId ? { ...r, points } : r)));
        try {
            await updateRoom(plan.id, roomId, { points });
        } catch (error) {
            onPlansChange(previous);
            toast.error(extractErrorMessage(error, "Could not save the room's outline."));
        }
    };

    // The plants in a room (where rooms overlap, the smaller one wins, as on the plant page).
    const plantsInRoom = (roomId: number) =>
        plan.placements
            .filter((pl) => roomAt(plan, pl.x, pl.y)?.id === roomId)
            .map((pl) => plantsById.get(pl.plant_id))
            .filter((p): p is Plant => p !== undefined && !p.is_archived);

    const roomForSheet =
        roomForm?.roomId != null ? (plan.rooms.find((r) => r.id === roomForm.roomId) ?? null) : null;
    const infoRoom = infoRoomId !== null ? (plan.rooms.find((r) => r.id === infoRoomId) ?? null) : null;
    const redrawnRoom = draft?.roomId != null ? plan.rooms.find((r) => r.id === draft.roomId) : undefined;
    const draftColor = redrawnRoom ? roomColor(redrawnRoom) : nextRoomColor(plan);
    const roomsInteractive = !draft && (!editMode || editTarget === "rooms");

    const sheetPlant = sheetPlantId !== null ? plantsById.get(sheetPlantId) : undefined;
    const sheetPlacement = sheetPlant ? plan.placements.find((pl) => pl.plant_id === sheetPlant.id) : undefined;
    const sheetRoom = sheetPlacement ? roomAt(plan, sheetPlacement.x, sheetPlacement.y) : null;
    const sheetStatus = sheetPlant ? getWateringStatus(sheetPlant, timezone) : null;
    const placingPlant = placingPlantId !== null ? plantsById.get(placingPlantId) : undefined;
    const ratio = plan.width / plan.height;
    const showLabels = view.scale >= 1.5 || editMode;

    return (
        <div className="floor-plan">
            <div className="floor-plan-toolbar">
                {plans.length > 1 && (
                    <div className="floor-plan-tabs" role="tablist" aria-label="Floor plans">
                        {plans.map((p) => (
                            <button
                                key={p.id}
                                role="tab"
                                aria-selected={p.id === plan.id}
                                className={p.id === plan.id ? "active" : ""}
                                onClick={() => onSelectPlan(p.id)}
                            >
                                {p.name}
                            </button>
                        ))}
                    </div>
                )}
                <div className="floor-plan-actions">
                    {!editMode && dueOnPlan.length > 0 && canEdit && (
                        <button
                            className="floor-plan-water-due"
                            onClick={() => handleWater(dueOnPlan)}
                            disabled={watering}
                        >
                            <FontAwesomeIcon icon={faDroplet} /> Water {dueOnPlan.length} due
                        </button>
                    )}
                    {canEdit && (
                        <button
                            className={`floor-plan-edit${editMode ? " active" : ""}`}
                            onClick={() => {
                                setEditMode(!editMode);
                                setPlacingPlantId(null);
                                setDraft(null);
                            }}
                            aria-pressed={editMode}
                        >
                            <FontAwesomeIcon icon={editMode ? faCheck : faPen} /> {editMode ? "Done" : "Edit"}
                        </button>
                    )}
                </div>
            </div>
            {plan.address && <p className="floor-plan-address">{plan.address}</p>}

            <div
                ref={viewportRef}
                className={`floor-plan-viewport${placingPlant || draft ? " placing" : ""}${draft ? " drawing" : ""}`}
                style={
                    {
                        aspectRatio: `${plan.width} / ${plan.height}`,
                        width: `min(100%, calc((100dvh - 260px) * ${ratio}))`,
                        "--marker-size": `${markerSize}px`,
                    } as React.CSSProperties
                }
                {...handlers}
            >
                <div
                    ref={contentRef}
                    className="floor-plan-content"
                    style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
                    onClick={handlePlanClick}
                >
                    <img
                        src={`/api/uploads/${plan.image_path}?size=${view.scale > 1.5 ? "original" : "medium"}`}
                        alt={`Floor plan: ${plan.name}`}
                        draggable={false}
                    />
                    {(plan.rooms.length > 0 || draft) && (
                        <svg className="plan-rooms" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
                            {plan.rooms
                                .filter((room) => room.id !== draft?.roomId)
                                .map((room) => (
                                    <polygon
                                        key={room.id}
                                        points={svgPoints(room.points)}
                                        style={{ "--room-color": roomColor(room) } as React.CSSProperties}
                                    />
                                ))}
                            {draft && draft.points.length > 1 && (
                                <polygon
                                    className="plan-room-draft"
                                    points={svgPoints(draft.points)}
                                    style={{ "--room-color": draftColor } as React.CSSProperties}
                                />
                            )}
                        </svg>
                    )}
                    {draft?.points.map(([x, y], index) => {
                        const style = {
                            left: `${x * 100}%`,
                            top: `${y * 100}%`,
                            transform: `translate(-50%, -50%) scale(${1 / view.scale})`,
                            "--room-color": draftColor,
                        } as React.CSSProperties;
                        // Tapping the first corner again closes the shape.
                        return index === 0 && draft.points.length >= 3 ? (
                            <button
                                key={index}
                                type="button"
                                className="plan-room-corner first"
                                style={style}
                                aria-label="Close the room here"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    if (!wasGesture()) finishDraft();
                                }}
                            />
                        ) : (
                            <span key={index} className="plan-room-corner" style={style} aria-hidden="true" />
                        );
                    })}
                    {!draft &&
                        plan.rooms.map((room) => {
                            const [x, y] = roomLabelPoint(room.points);
                            const style = {
                                left: `${x * 100}%`,
                                top: `${y * 100}%`,
                                transform: `translate(-50%, -50%) scale(${1 / view.scale})`,
                                "--room-color": roomColor(room),
                            } as React.CSSProperties;
                            return roomsInteractive ? (
                                <button
                                    key={room.id}
                                    type="button"
                                    className="plan-room-label"
                                    style={style}
                                    aria-label={editMode ? `Edit room ${room.name}` : `Room ${room.name}`}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        if (wasGesture()) return;
                                        if (editMode) setRoomForm({ roomId: room.id, points: null });
                                        else setInfoRoomId(room.id);
                                    }}
                                >
                                    {room.name}
                                </button>
                            ) : (
                                <span key={room.id} className="plan-room-label" style={style}>
                                    {room.name}
                                </span>
                            );
                        })}
                    {groups.map((group) => {
                        if (group.length > 1) {
                            const lead = group[0];
                            const x = group.reduce((sum, m) => sum + m.placement.x, 0) / group.length;
                            const y = group.reduce((sum, m) => sum + m.placement.y, 0) / group.length;
                            const thumb = latestThumb(lead.plant);
                            const due = group.filter((m) => m.status?.needsWater).length;
                            return (
                                <button
                                    key={`group-${lead.plant.id}`}
                                    type="button"
                                    className={`plan-marker plan-cluster plan-marker--${lead.variant}`}
                                    style={{
                                        left: `${x * 100}%`,
                                        top: `${y * 100}%`,
                                        transform: `translate(-50%, -50%) scale(${1 / view.scale})`,
                                    }}
                                    aria-label={`${group.length} plants${due ? `, ${due} need water` : ""}: ${group
                                        .map((m) => m.plant.name)
                                        .join(", ")}. Zoom in`}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        if (!wasGesture()) zoomToward(x, y);
                                    }}
                                >
                                    {thumb ? (
                                        <img src={thumb} alt="" draggable={false} />
                                    ) : (
                                        <span>{lead.plant.name.charAt(0)}</span>
                                    )}
                                    <span className="plan-cluster-count" aria-hidden="true">
                                        {group.length}
                                    </span>
                                    {due > 0 && (
                                        <span className="plan-marker-due" aria-hidden="true">
                                            <FontAwesomeIcon icon={faDroplet} />
                                        </span>
                                    )}
                                </button>
                            );
                        }
                        const { placement, plant, status, variant } = group[0];
                        const position = drag?.plantId === plant.id ? drag : placement;
                        const thumb = latestThumb(plant);
                        return (
                            <button
                                key={plant.id}
                                type="button"
                                className={`plan-marker plan-marker--${variant}${drag?.plantId === plant.id ? " dragging" : ""}${
                                    plant.id === focusPlantId ? " focused" : ""
                                }`}
                                style={{
                                    left: `${position.x * 100}%`,
                                    top: `${position.y * 100}%`,
                                    transform: `translate(-50%, -50%) scale(${1 / view.scale})`,
                                }}
                                aria-label={`${plant.name}: ${status ? formatWateringDue(status) : "no watering schedule"}`}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    if (!wasGesture() && !drag) setSheetPlantId(plant.id);
                                }}
                                onPointerDown={(e) => onMarkerPointerDown(e, plant.id)}
                                onPointerMove={onMarkerPointerMove}
                                onPointerUp={onMarkerPointerUp}
                                onPointerCancel={onMarkerPointerUp}
                            >
                                {thumb ? (
                                    <img src={thumb} alt="" draggable={false} />
                                ) : (
                                    <span>{plant.name.charAt(0)}</span>
                                )}
                                {variant === "due" && (
                                    <span className="plan-marker-due" aria-hidden="true">
                                        <FontAwesomeIcon icon={faDroplet} />
                                    </span>
                                )}
                                {showLabels && <span className="plan-marker-label">{plant.name}</span>}
                            </button>
                        );
                    })}
                </div>
                <div className="floor-plan-zoom">
                    <button type="button" onClick={() => zoomBy(1.5)} aria-label="Zoom in">
                        <FontAwesomeIcon icon={faMagnifyingGlassPlus} />
                    </button>
                    <button
                        type="button"
                        onClick={() => zoomBy(1 / 1.5)}
                        aria-label="Zoom out"
                        disabled={view.scale <= 1}
                    >
                        <FontAwesomeIcon icon={faMagnifyingGlassMinus} />
                    </button>
                    {view.scale > 1 && (
                        <button type="button" onClick={reset} aria-label="Reset zoom">
                            <FontAwesomeIcon icon={faRotateLeft} />
                        </button>
                    )}
                </div>
            </div>

            <ul className="floor-plan-legend" aria-label="Legend">
                <li>
                    <span className="legend-ring legend-ring--due" aria-hidden="true" /> Needs water
                </li>
                <li>
                    <span className="legend-ring legend-ring--soon" aria-hidden="true" /> Tomorrow
                </li>
                <li>
                    <span className="legend-ring legend-ring--ok" aria-hidden="true" /> OK
                </li>
                <li>
                    <span className="legend-ring legend-ring--none" aria-hidden="true" /> No schedule
                </li>
            </ul>

            {editMode && (
                <div className="floor-plan-edit-target" role="group" aria-label="What to edit">
                    <button
                        type="button"
                        aria-pressed={editTarget === "plants"}
                        onClick={() => {
                            setEditTarget("plants");
                            setDraft(null);
                        }}
                    >
                        Plants
                    </button>
                    <button
                        type="button"
                        aria-pressed={editTarget === "rooms"}
                        onClick={() => {
                            setEditTarget("rooms");
                            setPlacingPlantId(null);
                        }}
                    >
                        Rooms
                    </button>
                </div>
            )}

            {editMode && editTarget === "rooms" && (
                <div className="floor-plan-tray">
                    <p className="floor-plan-hint" aria-live="polite">
                        {draft
                            ? draft.points.length < 3
                                ? `Tap the plan at each corner of the room (${draft.points.length} of at least 3).`
                                : `${draft.points.length} corners. Tap more, or finish the room.`
                            : plan.rooms.length
                              ? "Tap a room to edit it, or draw a new one."
                              : "Draw your rooms to note light, temperature and humidity for the plants in them."}
                    </p>
                    {draft ? (
                        <div className="floor-plan-draft-actions">
                            <button
                                type="button"
                                onClick={() => setDraft({ ...draft, points: draft.points.slice(0, -1) })}
                                disabled={draft.points.length === 0}
                            >
                                <FontAwesomeIcon icon={faRotateLeft} /> Undo corner
                            </button>
                            <button type="button" onClick={() => setDraft(null)}>
                                <FontAwesomeIcon icon={faXmark} /> Cancel
                            </button>
                            <button
                                type="button"
                                className="primary"
                                onClick={finishDraft}
                                disabled={draft.points.length < 3}
                            >
                                <FontAwesomeIcon icon={faCheck} /> Finish room
                            </button>
                        </div>
                    ) : (
                        <div className="floor-plan-tray-list" role="group" aria-label="Rooms on this plan">
                            {plan.rooms.map((room) => (
                                <button
                                    key={room.id}
                                    type="button"
                                    className="floor-plan-tray-item"
                                    onClick={() => setRoomForm({ roomId: room.id, points: null })}
                                >
                                    <span
                                        className="room-swatch"
                                        style={{ background: roomColor(room) }}
                                        aria-hidden="true"
                                    />
                                    <span className="name">{room.name}</span>
                                </button>
                            ))}
                            <button
                                type="button"
                                className="floor-plan-tray-item floor-plan-draw-room"
                                onClick={() => setDraft({ roomId: null, points: [] })}
                            >
                                <FontAwesomeIcon icon={faDrawPolygon} />
                                <span className="name">Draw room</span>
                            </button>
                        </div>
                    )}
                </div>
            )}

            {editMode && editTarget === "plants" && (
                <div className="floor-plan-tray">
                    <p className="floor-plan-hint">
                        {placingPlant
                            ? `Tap the plan to place ${placingPlant.name}.`
                            : "Pick a plant, then tap the plan. Long-press a placed plant to move it."}
                    </p>
                    <input
                        type="search"
                        placeholder="Find a plant…"
                        value={trayFilter}
                        onChange={(e) => setTrayFilter(e.target.value)}
                        aria-label="Filter unplaced plants"
                    />
                    <div className="floor-plan-tray-list" role="listbox" aria-label="Plants not on a plan yet">
                        {trayPlants.length === 0 && (
                            <span className="floor-plan-tray-empty">Every plant is placed.</span>
                        )}
                        {trayPlants.map((p) => {
                            const thumb = latestThumb(p);
                            return (
                                <button
                                    key={p.id}
                                    type="button"
                                    role="option"
                                    aria-selected={placingPlantId === p.id}
                                    className={`floor-plan-tray-item${placingPlantId === p.id ? " selected" : ""}`}
                                    onClick={() => setPlacingPlantId(placingPlantId === p.id ? null : p.id)}
                                >
                                    {thumb ? (
                                        <img src={thumb} alt="" />
                                    ) : (
                                        <span className="initial">{p.name.charAt(0)}</span>
                                    )}
                                    <span className="name">{p.name}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}

            {sheetPlant && (
                <div className="plan-sheet-overlay" onClick={closeSheet}>
                    <div
                        className="plan-sheet"
                        ref={modalRef}
                        role="dialog"
                        aria-modal="true"
                        aria-label={sheetPlant.name}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <button className="plan-sheet-close" onClick={closeSheet} aria-label="Close">
                            <FontAwesomeIcon icon={faXmark} />
                        </button>
                        <div className="plan-sheet-head">
                            {latestThumb(sheetPlant) ? (
                                <img src={latestThumb(sheetPlant)!} alt="" />
                            ) : (
                                <span className="initial">{sheetPlant.name.charAt(0)}</span>
                            )}
                            <div>
                                <h3>{sheetPlant.name}</h3>
                                {sheetPlant.species && <p className="species">{sheetPlant.species}</p>}
                            </div>
                        </div>
                        <p
                            className={`plan-sheet-status plan-sheet-status--${sheetStatus ? wateringBadgeVariant(sheetStatus) : "none"}`}
                        >
                            {sheetStatus ? formatWateringDue(sheetStatus) : "No watering schedule"} · Watered{" "}
                            {formatLastWateredShort(sheetPlant.last_watered ?? null, timezone)}
                        </p>
                        {sheetRoom && (
                            <p className="plan-sheet-room">
                                <span
                                    className="room-swatch"
                                    style={{ background: roomColor(sheetRoom) }}
                                    aria-hidden="true"
                                />
                                <span>
                                    <strong>{sheetRoom.name}</strong>
                                    {describeRoom(sheetRoom, temperatureUnit) && ` · ${describeRoom(sheetRoom, temperatureUnit)}`}
                                </span>
                            </p>
                        )}
                        <div className="plan-sheet-actions">
                            {canEdit && (
                                <button
                                    className="plan-sheet-water"
                                    onClick={() => handleWater([sheetPlant.id])}
                                    disabled={watering}
                                >
                                    <FontAwesomeIcon icon={faDroplet} /> Water
                                </button>
                            )}
                            <Link to={`/plant/${sheetPlant.id}`} className="plan-sheet-open">
                                <FontAwesomeIcon icon={faArrowUpRightFromSquare} /> Open
                            </Link>
                            {editMode && (
                                <button className="plan-sheet-remove" onClick={() => handleRemove(sheetPlant.id)}>
                                    <FontAwesomeIcon icon={faTrash} /> Remove from plan
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {roomForm && (
                <RoomFormSheet
                    key={roomForm.roomId ?? "new"}
                    planId={plan.id}
                    room={roomForSheet}
                    points={roomForm.points}
                    draftColor={nextRoomColor(plan)}
                    onClose={() => setRoomForm(null)}
                    onSaved={handleRoomSaved}
                    onDeleted={handleRoomDeleted}
                    onRedraw={(roomId) => {
                        setRoomForm(null);
                        setEditMode(true);
                        setEditTarget("rooms");
                        setDraft({ roomId, points: [] });
                    }}
                />
            )}

            {infoRoom && (
                <RoomInfoSheet
                    room={infoRoom}
                    plants={plantsInRoom(infoRoom.id)}
                    timezone={timezone}
                    canEdit={canEdit}
                    watering={watering}
                    onClose={() => setInfoRoomId(null)}
                    onWater={(plantIds) => handleWater(plantIds)}
                    onEdit={() => {
                        setInfoRoomId(null);
                        setEditMode(true);
                        setEditTarget("rooms");
                        setPlacingPlantId(null);
                        setRoomForm({ roomId: infoRoom.id, points: null });
                    }}
                />
            )}
        </div>
    );
}
