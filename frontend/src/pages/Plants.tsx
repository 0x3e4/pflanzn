import React, { useEffect, useMemo, useRef, useState } from "react";
import LoginHint from "../components/LoginHint";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
    fetchPlants,
    createPlant,
    uploadPlantImage,
    identifyPlant,
    updatePlant,
    identifyPlantFromImage,
    waterPlant,
    archivePlant,
} from "../services/PlantService";
import { Plant } from "../types/Plant";
import { Tag } from "../types/Tag";
import { fetchTags } from "../services/TagService";
import { extractErrorMessage } from "../services/apiClient";
import "../styles/plants.css";
import { toast } from "react-toastify";
import { DateTime } from "luxon";
import IdentifyResults from "../components/IdentifyResults";
import PhotoDropOverlay from "../components/PhotoDropOverlay";
import { DropTarget, usePhotoDrop } from "../hooks/usePhotoDrop";
import EditableDiv from "../components/EditableDiv";
import FloorPlanView from "../components/FloorPlanView";
import { fetchFloorPlans } from "../services/FloorPlanService";
import { FloorPlan } from "../types/FloorPlan";
import {
    describeRoomHashtag,
    hashtagKey,
    plantRoomKeys,
    ROOM_HASHTAG_ID_BASE,
    roomColor,
    RoomHashtag,
    roomHashtags,
} from "../services/floorPlanRooms";
import { useShare } from "../context/ShareContext";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
    faUpload,
    faPlus,
    faSeedling,
    faCircleXmark,
    faFingerprint,
    faDroplet,
    faTrashCanArrowUp,
    faLeaf,
    faFont,
    faSliders,
    faExpand,
    faCompress,
    faArrowDownWideShort,
    faArrowUpShortWide,
    faGrip,
    faList,
    faMap,
} from "@fortawesome/free-solid-svg-icons";
import { useAuth } from "../context/AuthContext";
import { useConfig } from "../context/ConfigContext";
import { setOverlayOpen } from "../services/overlayControl";
import Skeleton from "react-loading-skeleton";
import "react-loading-skeleton/dist/skeleton.css";
import { getUiPreferences } from "../config/uiPreferences";
import { getViewPreferences, PlantsViewMode, updatePlantsViewPreferences } from "../config/viewPreferences";
import {
    formatLastWateredShort,
    formatWateringDue,
    getFertilizingStatus,
    getWateringStatus,
    wateringBadgeVariant,
} from "../services/wateringSchedule";
import "../styles/listView.css";
import { previewSource } from "../services/imageSources";
import { useUiPreferences } from "../hooks/useUiPreferences";

// A grid card is about this wide (auto-fill columns of 240px and up), so the browser picks
// the 300px thumb on ordinary screens and the 800px one on HiDPI ones.
const CARD_WIDTH = 300;

/** One dot per room in its colour, so same-named rooms on different plans tell apart. */
const RoomDots = ({ hashtag }: { hashtag: RoomHashtag }) => (
    <span className="hashtag-room-dots" aria-hidden="true">
        {hashtag.rooms.map(({ room }) => (
            <span key={room.id} className="hashtag-room-dot" style={{ background: roomColor(room) }} />
        ))}
    </span>
);

export default function Plants() {
    const [plants, setPlants] = useState<Plant[]>([]);
    const [loading, setLoading] = useState<boolean>(true);
    const [error, setError] = useState<string | null>(null);
    const [newPlant, setNewPlant] = useState({ name: "", species: "" });
    const [newPlantInterval, setNewPlantInterval] = useState("");
    const [file, setFile] = useState<File | null>(null);
    // More photos dropped together with `file`: uploaded to the new plant after it.
    const [extraFiles, setExtraFiles] = useState<File[]>([]);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [modalOpen, setModalOpen] = useState(false);
    const [allTags, setAllTags] = useState<Tag[]>([]);
    // Links from the statistics page open the list filtered: ?needs_water=1 and ?tag=<name>
    // (the tag is matched by name once the tags are loaded, in fetchTagsFromService).
    const [searchParams] = useSearchParams();
    const needsWaterParam = searchParams.get("needs_water") === "1";
    const tagParam = searchParams.get("tag");
    // Read once, when the tags arrive; a ref so the loader doesn't depend on it.
    const linkedTagName = useRef(tagParam);
    const [selectedTagId, setSelectedTagId] = useState<number | null>(() =>
        needsWaterParam || tagParam ? null : getViewPreferences().plants.selectedTagId,
    );
    const [archiveModalOpen, setArchiveModalOpen] = useState(false);
    const [unarchiveReason, setUnarchiveReason] = useState("");
    const [selectedPlantToUnarchive, setSelectedPlantToUnarchive] = useState<number | null>(null);
    const [isStretched, setIsStretched] = useState(() => getUiPreferences().defaultWidescreen);
    const [loadedImages, setLoadedImages] = useState<Set<number>>(new Set());
    // #needs_fertilizer and #toxic: automatic tags like #needs_water, one at a time, not remembered.
    const [careFilter, setCareFilter] = useState<"needs_fertilizer" | "toxic" | null>(null);
    const [needsWaterOnly, setNeedsWaterOnly] = useState<boolean>(() =>
        needsWaterParam ? true : tagParam ? false : getViewPreferences().plants.needsWaterOnly,
    );
    const [viewMode, setViewMode] = useState<PlantsViewMode>(() => getViewPreferences().plants.viewMode);
    const [floorPlans, setFloorPlans] = useState<FloorPlan[] | null>(null);
    const [selectedFloorPlanId, setSelectedFloorPlanId] = useState<number | null>(
        () => getViewPreferences().plants.selectedFloorPlanId,
    );
    // Set when arriving from a plant page ("Show on plan" / "Place on plan").
    const [planIntent, setPlanIntent] = useState<{ plantId: number; place: boolean } | null>(null);

    type FilterMode = "species" | "name";

    const [filterMode, setFilterMode] = useState<FilterMode>(() => getViewPreferences().plants.filterMode);
    const [selectedFilterValue, setSelectedFilterValue] = useState<string | null>(
        () => getViewPreferences().plants.selectedFilterValue,
    );

    type SortOption =
        | "lastWateredDesc"
        | "lastWateredAsc"
        | "idDesc"
        | "idAsc"
        | "lastImageUploadedDesc"
        | "lastImageUploadedAsc"
        | "nextWateringAsc"
        | "nextWateringDesc";

    const [sortBy, setSortBy] = useState<SortOption>(() => getViewPreferences().plants.sortBy);

    const sortField = sortBy.replace(/(Desc|Asc)$/, "");
    const sortDir: "asc" | "desc" = sortBy.endsWith("Desc") ? "desc" : "asc";
    const composeSort = (field: string, dir: "asc" | "desc") =>
        `${field}${dir === "desc" ? "Desc" : "Asc"}` as SortOption;

    const [modalIdentifyResults, setModalIdentifyResults] = useState<
        { species: string; commonName: string; score: string; images: string[] }[] | null
    >(null);

    const [plantIdentifyResults, setPlantIdentifyResults] = useState<{
        plantId: number;
        results: { species: string; commonName: string; score: string; images: string[] }[];
    } | null>(null);

    const { isLoggedIn } = useAuth();
    const [filtersOpen, setFiltersOpen] = useState(false);
    const { isShareAccess } = useShare();
    const { tz: timezone, identificationEnabled, floorPlansEnabled, authMode } = useConfig();
    const { imageQuality } = useUiPreferences();
    // Floor plans show the inside of someone's home: members only (the API enforces it too).
    const canSeePlans = floorPlansEnabled && !isShareAccess && (authMode === "no" || isLoggedIn);
    // Rooms act as hashtags of the plants in them (members only: share viewers get no plans).
    const hashtagRooms = useMemo(
        () => (canSeePlans && floorPlans ? roomHashtags(floorPlans, allTags) : []),
        [canSeePlans, floorPlans, allTags],
    );
    const roomKeyByPlant = useMemo(
        () => (canSeePlans && floorPlans ? plantRoomKeys(floorPlans) : new Map<number, string>()),
        [canSeePlans, floorPlans],
    );
    // The selected hashtag by name: a tag and a room of the same name are one hashtag, so a plant
    // matches it through any tag of that name or the room it stands in.
    const selectedHashtagKey =
        selectedTagId === null || selectedTagId === -1 || selectedTagId === -2
            ? undefined
            : selectedTagId > 0
              ? (() => {
                    const tag = allTags.find((t) => t.id === selectedTagId);
                    return tag ? hashtagKey(tag.name) : undefined;
                })()
              : hashtagRooms.find((h) => h.rooms.some((r) => ROOM_HASHTAG_ID_BASE - r.room.id === selectedTagId))?.key;
    const canEditPlans = authMode === "no" || isLoggedIn;
    const effectiveViewMode: PlantsViewMode = viewMode === "plan" && !canSeePlans ? "grid" : viewMode;

    const [selectedDateTime, setSelectedDateTime] = useState<string>(
        DateTime.now().setZone(timezone).toISO({ includeOffset: false }) ?? "",
    );

    const [searchTerm, setSearchTerm] = useState<string>("");
    const speciesFilter = searchParams.get("species");
    const location = useLocation();
    const navigate = useNavigate();

    useEffect(() => {
        fetchPlantsFromService();
        fetchTagsFromService();
    }, []);

    useEffect(() => {
        if (speciesFilter) {
            setFilterMode("species");
            setSelectedFilterValue(speciesFilter);
            setSelectedTagId(null);
        }
    }, [speciesFilter]);

    // Open the add-plant modal pre-filled when navigated here from the camera-icon
    // identification flow (Navbar/BottomNav passes name+species via router state).
    useEffect(() => {
        const prefill = (
            location.state as {
                prefillNewPlant?: { name: string; species: string; file?: File | null };
            } | null
        )?.prefillNewPlant;
        if (prefill) {
            setNewPlant({ name: prefill.name || "", species: prefill.species || "" });
            setFile(prefill.file ?? null);
            setModalOpen(true);
            // Clear the state so a refresh / back-nav doesn't re-trigger.
            navigate(location.pathname + location.search, { replace: true, state: null });
        }
    }, [location.state]);

    // Photos dragged onto the page: onto a plant, they join it; anywhere else, they start a new one.
    const canDropPhotos = isLoggedIn && !isShareAccess;
    const handlePhotoDrop = async (photos: File[], target: DropTarget | null) => {
        if (!photos.length) {
            toast.warning("Only photos can be dropped here.");
            return;
        }
        if (target) {
            try {
                for (const photo of photos) {
                    await uploadPlantImage(target.plantId, photo);
                }
                toast.success(`${photos.length === 1 ? "Photo" : `${photos.length} photos`} added to ${target.name}.`);
                fetchPlantsFromService();
            } catch (err) {
                toast.error(extractErrorMessage(err, "Failed to upload the photo."));
            }
            return;
        }
        setModalIdentifyResults(null);
        setFile(photos[0]);
        setExtraFiles(photos.slice(1));
        setModalOpen(true);
    };
    const { dragging: draggingPhotos, target: dropTarget } = usePhotoDrop(canDropPhotos, handlePhotoDrop);

    useEffect(() => {
        const intent = (location.state as { floorPlan?: { plantId: number; planId?: number; place?: boolean } } | null)
            ?.floorPlan;
        if (intent) {
            setViewMode("plan");
            setPlanIntent({ plantId: intent.plantId, place: Boolean(intent.place) });
            if (intent.planId) setSelectedFloorPlanId(intent.planId);
            navigate(location.pathname + location.search, { replace: true, state: null });
        }
    }, [location.state, location.pathname, location.search, navigate]);

    useEffect(() => {
        if (!canSeePlans) return;
        fetchFloorPlans()
            .then((plans) => {
                setFloorPlans(plans);
                // Room hashtags exist once the plans are here: open a ?tag= link to a room that has
                // no tag of its own, and drop a remembered room hashtag whose room is gone.
                const hashtags = roomHashtags(plans, []);
                const linked = linkedTagName.current
                    ? hashtags.find((h) => h.key === hashtagKey(linkedTagName.current!))
                    : undefined;
                setSelectedTagId((current) =>
                    current === null && linked
                        ? linked.id
                        : current !== null &&
                            current <= ROOM_HASHTAG_ID_BASE &&
                            !hashtags.some((h) => h.rooms.some((r) => ROOM_HASHTAG_ID_BASE - r.room.id === current))
                          ? null
                          : current,
                );
            })
            .catch((err) => toast.error(extractErrorMessage(err, "Failed to load floor plans.")));
    }, [canSeePlans]);

    useEffect(() => {
        updatePlantsViewPreferences({ selectedFloorPlanId });
    }, [selectedFloorPlanId]);

    useEffect(() => {
        if (plants.length === 0) {
            setLoadedImages(new Set());
        }
    }, [plants.length]);

    // Persist filter/sort selections so they survive navigation. These only
    // mirror state into localStorage (never set state), so there is no loop.
    useEffect(() => {
        updatePlantsViewPreferences({ selectedTagId });
    }, [selectedTagId]);

    useEffect(() => {
        updatePlantsViewPreferences({ sortBy });
    }, [sortBy]);

    useEffect(() => {
        updatePlantsViewPreferences({ filterMode });
    }, [filterMode]);

    useEffect(() => {
        updatePlantsViewPreferences({ selectedFilterValue });
    }, [selectedFilterValue]);

    useEffect(() => {
        updatePlantsViewPreferences({ needsWaterOnly });
    }, [needsWaterOnly]);

    useEffect(() => {
        updatePlantsViewPreferences({ viewMode });
    }, [viewMode]);

    const handleImageLoad = (plantId: number) => {
        setLoadedImages((prev) => new Set(prev).add(plantId));
    };

    const handleImageError = (plantId: number) => {
        setLoadedImages((prev) => new Set(prev).add(plantId));
    };

    const fetchPlantsFromService = async () => {
        try {
            const data = await fetchPlants();
            setPlants(data);
        } catch (err) {
            toast.error((err as Error).message);
            setError((err as Error).message);
        } finally {
            setLoading(false);
        }
    };

    const fetchTagsFromService = async () => {
        try {
            const tags = await fetchTags();
            setAllTags(tags);
            // If a persisted custom-tag filter points at a tag that no longer
            // exists, fall back to #all so the user isn't shown an empty list.
            // The specials (-1 archive, -2 untagged) and #all (null) are always valid.
            const linkedTag = linkedTagName.current ? tags.find((t) => t.name === linkedTagName.current) : undefined;
            setSelectedTagId((current) =>
                linkedTag
                    ? linkedTag.id
                    : current !== null && current > 0 && !tags.some((t) => t.id === current)
                      ? null
                      : current,
            );
        } catch (err) {
            toast.error((err as Error).message);
        }
    };

    const resetModal = () => {
        setNewPlant({ name: "", species: "" });
        setNewPlantInterval("");
        setFile(null);
        setExtraFiles([]);
        setModalIdentifyResults(null);
        setModalOpen(false);
    };

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const selectedFile = e.target.files?.[0] || null;
        setFile(selectedFile);
        setExtraFiles([]);
        setModalIdentifyResults(null);
    };

    const handleCreatePlant = async () => {
        if (!isLoggedIn) {
            toast.error("You must be logged in to add plants.");
            return;
        }

        try {
            const interval = parseInt(newPlantInterval, 10);
            const createdPlant = await createPlant(
                newPlant.name,
                newPlant.species,
                undefined,
                interval >= 1 && interval <= 365 ? interval : null,
            );
            toast.success("Plant created!");

            const photos = file ? [file, ...extraFiles] : [];
            for (const photo of photos) {
                await uploadPlantImage(createdPlant.id, photo);
            }
            if (photos.length)
                toast.success(photos.length === 1 ? "Image uploaded!" : `${photos.length} images uploaded!`);

            fetchPlantsFromService();
            resetModal();
        } catch (err) {
            toast.error((err as Error).message);
        }
    };

    const handleWaterPlant = async (plantId: number) => {
        if (!isLoggedIn) {
            toast.error("You must be logged in to water plants.");
            return;
        }

        // Convert current local time to UTC before sending
        const currentDateTimeUTC = DateTime.now().toUTC().toISO({ includeOffset: false });

        try {
            await waterPlant(plantId, { watered_at: currentDateTimeUTC });

            const currentDateTimeLocale = DateTime.fromISO(currentDateTimeUTC, { zone: "utc" })
                .setZone(timezone)
                .toISO({ includeOffset: false });

            // Update only the specific plant's data without refetching everything
            setPlants((prevPlants) =>
                prevPlants.map((plant) =>
                    plant.id === plantId ? { ...plant, last_watered: currentDateTimeLocale } : plant,
                ),
            );

            toast.success(`Plant watered!`);
        } catch (err) {
            toast.error((err as Error).message);
        }
    };

    const handleUnarchivePlant = async () => {
        if (!isLoggedIn || selectedPlantToUnarchive === null) {
            toast.error("You must be logged in to restore plants.");
            return;
        }

        try {
            await archivePlant(selectedPlantToUnarchive, false, unarchiveReason);
            toast.success("Plant restored from archive!");
            fetchPlantsFromService();
        } catch (err) {
            toast.error((err as Error).message);
        } finally {
            setArchiveModalOpen(false);
            setUnarchiveReason("");
            setSelectedPlantToUnarchive(null);
        }
    };

    const handleIdentifyExistingPlant = async (plantId: number) => {
        if (!isLoggedIn) {
            toast.error("You must be logged in to identify plants.");
            return;
        }

        try {
            const result = await identifyPlant(plantId);

            if (result.identified_species.length === 0) {
                toast.warning("No species found.");
                return;
            }

            setPlantIdentifyResults({
                plantId,
                results: result.identified_species.map((r: any) => ({
                    species: r.scientific_name || "Unknown",
                    commonName: r.common_name || "No common name",
                    score: r.score.toString(),
                    images: r.images,
                })),
            });
        } catch (err) {
            toast.error((err as Error).message);
        }
    };

    // Watering from the floor plan (one plant or "water all due" on a plan): now.
    const handleWaterPlantIds = async (plantIds: number[]) => {
        const nowUTC = DateTime.now().toUTC().toISO({ includeOffset: false });
        try {
            for (const plantId of plantIds) {
                await waterPlant(plantId, { watered_at: nowUTC });
            }
            toast.success(plantIds.length === 1 ? "Watered!" : `Watered ${plantIds.length} plants!`);
            fetchPlantsFromService();
        } catch (err) {
            toast.error(extractErrorMessage(err, "Failed to water plants."));
        }
    };

    // Water the plant (log watering date)
    const handleWaterVisiblePlants = async () => {
        if (!isLoggedIn) {
            toast.error("You must be logged in to water plants.");
            return;
        }

        if (filteredPlants.length === 0) {
            toast.warning("No plants to water.");
            return;
        }

        try {
            // Convert the user's selected local time to UTC for storage
            const wateringDateTimeUTC = DateTime.fromISO(selectedDateTime, { zone: timezone })
                .toUTC()
                .toISO({ includeOffset: false });

            for (const plant of filteredPlants) {
                await waterPlant(plant.id, { watered_at: wateringDateTimeUTC });
            }
            toast.success(`Watered ${filteredPlants.length} plants!`);
            fetchPlantsFromService();
        } catch (error) {
            toast.error((error as Error).message || "Failed to water plants.");
        }
    };

    const handleUploadImageForPlant = async (plantId: number, e: React.ChangeEvent<HTMLInputElement>) => {
        if (!isLoggedIn) {
            toast.error("You must be logged in to add images to plants.");
            return;
        }

        const file = e.target.files?.[0];
        if (!file) return;

        try {
            await uploadPlantImage(plantId, file);
            toast.success("Image uploaded!");
            fetchPlantsFromService();
        } catch (err) {
            toast.error((err as Error).message);
        }
    };

    const handleIdentifyPlant = async () => {
        if (!file) return toast.error("Please select a file first.");

        try {
            const result = await identifyPlantFromImage(file);

            if (result.identified_species.length === 0) {
                toast.warning("No species identified.");
                return;
            }

            setModalIdentifyResults(
                result.identified_species.map((r: any) => ({
                    species: r.scientific_name || "Unknown",
                    commonName: r.common_name || "No common name",
                    score: r.score.toString(),
                    images: r.images,
                })),
            );
        } catch (err) {
            toast.error(extractErrorMessage(err, "Error identifying plant. Please try again."));
        }
    };

    const handleSelectSpecies = (species: string, commonName: string) => {
        setNewPlant({ name: commonName, species: species });
        setModalIdentifyResults(null);
    };

    const handleSelectSpeciesForExistingPlant = async (plantId: number, name: string, species: string) => {
        setPlantIdentifyResults(null);
        try {
            const updated: Plant = await updatePlant(plantId, { name, species });
            setPlants((prev) => prev.map((p) => (p.id === plantId ? updated : p)));
            toast.success(`Plant updated to ${name} (${species})`);
        } catch (err) {
            toast.error(extractErrorMessage(err, "Couldn't save the species. Try again."));
        }
    };

    const [selectedImage, setSelectedImage] = useState<string | null>(null);

    const wateringStatuses = new Map(plants.map((p) => [p.id, getWateringStatus(p, timezone)]));
    const plantsNeedingWater = plants.filter((p) => !p.is_archived && wateringStatuses.get(p.id)?.needsWater).length;
    const hasWateringSchedules = plants.some(
        (p) => !p.is_archived && (p.watering_interval_days || (p.sensor_id && p.moisture_min)),
    );
    const needsFertilizer = (p: Plant) => Boolean(getFertilizingStatus(p, timezone)?.needsFertilizer);
    const isToxic = (p: Plant) => Boolean(p.toxic_to_pets || p.toxic_to_people);
    const plantsNeedingFertilizer = plants.filter((p) => !p.is_archived && needsFertilizer(p)).length;
    const hasFertilizingSchedules = plants.some((p) => !p.is_archived && p.fertilizing_interval_days);
    const toxicPlants = plants.filter((p) => !p.is_archived && isToxic(p)).length;

    // Plants without a schedule sort last in both directions.
    const compareDue = (a: Plant, b: Plant, dir: 1 | -1) => {
        const da = wateringStatuses.get(a.id)?.daysUntilDue;
        const db = wateringStatuses.get(b.id)?.daysUntilDue;
        if (da === undefined && db === undefined) return 0;
        if (da === undefined) return 1;
        if (db === undefined) return -1;
        return (da - db) * dir;
    };

    const filteredPlants = plants
        .filter((p) => {
            const matchesTag =
                selectedTagId === -1
                    ? p.is_archived
                    : selectedTagId === -2
                      ? !p.is_archived && (!p.tags || p.tags.length === 0) && !roomKeyByPlant.has(p.id)
                      : selectedTagId === null
                        ? !p.is_archived
                        : !p.is_archived &&
                          (p.tags?.some(
                              (t) =>
                                  t.id === selectedTagId ||
                                  (selectedHashtagKey !== undefined && hashtagKey(t.name) === selectedHashtagKey),
                          ) ||
                              (selectedHashtagKey !== undefined && roomKeyByPlant.get(p.id) === selectedHashtagKey));

            const filterValue = filterMode === "species" ? p.species : p.name;
            const matchesFilterValue = !selectedFilterValue || filterValue === selectedFilterValue;

            const matchesSearch =
                !searchTerm ||
                p.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
                p.species?.toLowerCase().includes(searchTerm.toLowerCase());

            // #needs_water is an automatic tag that combines with the selected one.
            const matchesNeedsWater =
                !needsWaterOnly || selectedTagId === -1 || Boolean(wateringStatuses.get(p.id)?.needsWater);

            const matchesCare =
                selectedTagId === -1 ||
                careFilter === null ||
                (careFilter === "toxic" ? isToxic(p) : needsFertilizer(p));

            return matchesTag && matchesFilterValue && matchesSearch && matchesNeedsWater && matchesCare;
        })
        .sort((a, b) => {
            switch (sortBy) {
                case "idAsc":
                    return a.id - b.id;
                case "idDesc":
                    return b.id - a.id;
                case "lastWateredDesc":
                    return new Date(b.last_watered || 0).getTime() - new Date(a.last_watered || 0).getTime();
                case "lastWateredAsc":
                    return new Date(a.last_watered || 0).getTime() - new Date(b.last_watered || 0).getTime();
                case "lastImageUploadedDesc":
                    return (
                        new Date(
                            (b.images.length > 0
                                ? b.images.reduce((latest, img) =>
                                      new Date(img.uploaded_at) > new Date(latest.uploaded_at) ? img : latest,
                                  )
                                : { uploaded_at: 0 }
                            ).uploaded_at,
                        ).getTime() -
                        new Date(
                            (a.images.length > 0
                                ? a.images.reduce((latest, img) =>
                                      new Date(img.uploaded_at) > new Date(latest.uploaded_at) ? img : latest,
                                  )
                                : { uploaded_at: 0 }
                            ).uploaded_at,
                        ).getTime()
                    );
                case "nextWateringAsc":
                    return compareDue(a, b, 1);
                case "nextWateringDesc":
                    return compareDue(a, b, -1);
                case "lastImageUploadedAsc":
                    return (
                        new Date(
                            (a.images.length > 0
                                ? a.images.reduce((latest, img) =>
                                      new Date(img.uploaded_at) > new Date(latest.uploaded_at) ? img : latest,
                                  )
                                : { uploaded_at: 0 }
                            ).uploaded_at,
                        ).getTime() -
                        new Date(
                            (b.images.length > 0
                                ? b.images.reduce((latest, img) =>
                                      new Date(img.uploaded_at) > new Date(latest.uploaded_at) ? img : latest,
                                  )
                                : { uploaded_at: 0 }
                            ).uploaded_at,
                        ).getTime()
                    );
                default:
                    return 0;
            }
        });

    useEffect(() => {
        if (modalOpen || plantIdentifyResults || selectedImage || archiveModalOpen) {
            setOverlayOpen(true);
        } else {
            setOverlayOpen(false);
        }
    }, [modalOpen, plantIdentifyResults, selectedImage, archiveModalOpen]);

    if (error) return <p style={{ color: "red" }}>{error}</p>;

    return (
        <div className={`container plants-container${isStretched ? " plants-container--stretched" : ""}`}>
            {draggingPhotos && <PhotoDropOverlay target={dropTarget} />}
            <div className="plants-header">
                <h1>Plants</h1>
                <button
                    className="toggle-stretch-btn"
                    title={isStretched ? "Collapse container" : "Expand container"}
                    onClick={() => setIsStretched(!isStretched)}
                >
                    <FontAwesomeIcon icon={isStretched ? faCompress : faExpand} />
                </button>
                <div className="list-view-header-actions">
                    <div className="view-mode-toggle" role="group" aria-label="View mode">
                        <button
                            type="button"
                            className={viewMode === "grid" ? "active" : ""}
                            onClick={() => setViewMode("grid")}
                            title="Grid view"
                            aria-label="Grid view"
                            aria-pressed={viewMode === "grid"}
                        >
                            <FontAwesomeIcon icon={faGrip} />
                        </button>
                        <button
                            type="button"
                            className={viewMode === "list" ? "active" : ""}
                            onClick={() => setViewMode("list")}
                            title="List view"
                            aria-label="List view"
                            aria-pressed={viewMode === "list"}
                        >
                            <FontAwesomeIcon icon={faList} />
                        </button>
                        {canSeePlans && (
                            <button
                                type="button"
                                className={effectiveViewMode === "plan" ? "active" : ""}
                                onClick={() => setViewMode("plan")}
                                title="Floor plan"
                                aria-label="Floor plan view"
                                aria-pressed={effectiveViewMode === "plan"}
                            >
                                <FontAwesomeIcon icon={faMap} />
                            </button>
                        )}
                    </div>
                    {isLoggedIn && (
                        <button className="add-plant-btn" onClick={() => setModalOpen(true)}>
                            <FontAwesomeIcon icon={faPlus} />
                        </button>
                    )}
                </div>
            </div>

            <div className={`plant-filter-sort-bar${filtersOpen ? " filters-open" : ""}`}>
                <div className="plant-tag-filter">
                    {loading ? (
                        [...Array(6)].map((_, index) => (
                            <Skeleton key={index} width={80} height={28} borderRadius={999} />
                        ))
                    ) : (
                        <>
                            <span
                                className={`hashtag ${selectedTagId === null ? "active" : ""}`}
                                onClick={() => setSelectedTagId(null)}
                            >
                                #all
                            </span>
                            {allTags.map((tag) => {
                                const rooms = hashtagRooms.find((h) => h.tagged && h.id === tag.id);
                                const active =
                                    selectedTagId === tag.id ||
                                    (selectedTagId !== null &&
                                        selectedTagId <= ROOM_HASHTAG_ID_BASE &&
                                        selectedHashtagKey === hashtagKey(tag.name));
                                return (
                                    <span
                                        key={tag.id}
                                        className={`hashtag ${active ? "active" : ""}`}
                                        onClick={() => setSelectedTagId(tag.id)}
                                        title={rooms ? `#${tag.name} and ${describeRoomHashtag(rooms)}` : undefined}
                                    >
                                        #{tag.name}
                                        {rooms && <RoomDots hashtag={rooms} />}
                                    </span>
                                );
                            })}
                            {hashtagRooms
                                .filter((h) => !h.tagged)
                                .sort((a, b) => a.name.localeCompare(b.name))
                                .map((h) => (
                                    <span
                                        key={h.id}
                                        className={`hashtag hashtag-room ${selectedHashtagKey === h.key ? "active" : ""}`}
                                        onClick={() => setSelectedTagId(h.id)}
                                        title={describeRoomHashtag(h)}
                                    >
                                        #{h.name}
                                        <RoomDots hashtag={h} />
                                    </span>
                                ))}
                            {plants.some(
                                (p) => !p.is_archived && (!p.tags || p.tags.length === 0) && !roomKeyByPlant.has(p.id),
                            ) && (
                                <span
                                    className={`hashtag ${selectedTagId === -2 ? "active" : ""}`}
                                    onClick={() => setSelectedTagId(-2)}
                                >
                                    #untagged
                                </span>
                            )}
                            {(hasWateringSchedules || needsWaterOnly) && (
                                <span
                                    className={`hashtag hashtag-needs-water ${needsWaterOnly && selectedTagId !== -1 ? "active" : ""}`}
                                    onClick={() => {
                                        if (selectedTagId === -1) {
                                            setSelectedTagId(null);
                                            setNeedsWaterOnly(true);
                                        } else {
                                            setNeedsWaterOnly(!needsWaterOnly);
                                        }
                                    }}
                                    title="Plants whose watering schedule is due — combine with another tag"
                                >
                                    #needs_water
                                    <span className="hashtag-count">{plantsNeedingWater}</span>
                                </span>
                            )}
                            {(hasFertilizingSchedules || careFilter === "needs_fertilizer") && (
                                <span
                                    className={`hashtag hashtag-needs-fertilizer ${careFilter === "needs_fertilizer" && selectedTagId !== -1 ? "active" : ""}`}
                                    onClick={() => {
                                        if (selectedTagId === -1) setSelectedTagId(null);
                                        setCareFilter(
                                            careFilter === "needs_fertilizer" && selectedTagId !== -1
                                                ? null
                                                : "needs_fertilizer",
                                        );
                                    }}
                                    title="Plants whose fertilizing schedule is due — combine with another tag"
                                >
                                    #needs_fertilizer
                                    <span className="hashtag-count">{plantsNeedingFertilizer}</span>
                                </span>
                            )}
                            {(toxicPlants > 0 || careFilter === "toxic") && (
                                <span
                                    className={`hashtag hashtag-toxic ${careFilter === "toxic" && selectedTagId !== -1 ? "active" : ""}`}
                                    onClick={() => {
                                        if (selectedTagId === -1) setSelectedTagId(null);
                                        setCareFilter(careFilter === "toxic" && selectedTagId !== -1 ? null : "toxic");
                                    }}
                                    title="Plants marked toxic to pets or people — combine with another tag"
                                >
                                    #toxic
                                    <span className="hashtag-count">{toxicPlants}</span>
                                </span>
                            )}
                            <span
                                className={`hashtag hashtag-archive ${selectedTagId === -1 ? "active" : ""}`}
                                onClick={() => setSelectedTagId(-1)}
                            >
                                #archive
                            </span>
                        </>
                    )}
                </div>

                {!isLoggedIn && <LoginHint to="add plants, water them or add photos" />}
                {isLoggedIn && (
                    <div className="water-plant-input-container">
                        {isLoggedIn && (
                            <>
                                <button className="water-plant-btn" onClick={handleWaterVisiblePlants}>
                                    <FontAwesomeIcon icon={faDroplet} /> Water shown plants
                                </button>
                            </>
                        )}
                        <div className="water-plant-datetime">
                            <input
                                type="datetime-local"
                                value={selectedDateTime.slice(0, 16)}
                                onChange={(e) => setSelectedDateTime(e.target.value)}
                            />
                        </div>
                    </div>
                )}

                <div className="plant-search-container">
                    <input
                        type="text"
                        placeholder="Search plants…"
                        aria-label="Search plants"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="plant-search-input"
                    />
                    <button
                        type="button"
                        className="plant-filter-button"
                        aria-expanded={filtersOpen}
                        aria-label="Filter and sort"
                        onClick={() => setFiltersOpen((open) => !open)}
                    >
                        <FontAwesomeIcon icon={faSliders} />
                    </button>
                </div>

                <div className="filter-specie-name-container">
                    <div className="plant-filter-toggle">
                        <FontAwesomeIcon
                            icon={filterMode === "species" ? faFont : faLeaf}
                            title={`Filter by ${filterMode === "species" ? "name" : "species"}`}
                            onClick={() => setFilterMode(filterMode === "species" ? "name" : "species")}
                            className="filter-toggle-icon"
                        />
                    </div>

                    <div className="plant-filter-dropdown">
                        <select
                            value={selectedFilterValue || ""}
                            onChange={(e) => setSelectedFilterValue(e.target.value || null)}
                        >
                            <option value="">All {filterMode === "species" ? "species" : "names"}</option>
                            {[
                                ...new Set(
                                    plants
                                        .filter((p) => selectedTagId === -1 || !p.is_archived) // Only show options if not archived unless archive is active
                                        .map((p) => (filterMode === "species" ? p.species : p.name))
                                        .filter(Boolean),
                                ),
                            ]
                                .sort()
                                .map((value, idx) => (
                                    <option key={idx} value={value}>
                                        {value}
                                    </option>
                                ))}
                        </select>
                    </div>
                </div>

                <div className="plant-sort-container">
                    <select
                        id="sort-select"
                        value={sortField}
                        onChange={(e) =>
                            // "Due" reads naturally soonest-first, so start it ascending.
                            setSortBy(composeSort(e.target.value, e.target.value === "nextWatering" ? "asc" : sortDir))
                        }
                    >
                        <option value="id">Added</option>
                        <option value="lastWatered">Watered</option>
                        <option value="nextWatering">Due</option>
                        <option value="lastImageUploaded">Photo</option>
                    </select>
                    <button
                        type="button"
                        className="sort-direction-toggle"
                        onClick={() => setSortBy(composeSort(sortField, sortDir === "desc" ? "asc" : "desc"))}
                        title={sortDir === "desc" ? "Newest first" : "Oldest first"}
                        aria-label={
                            sortDir === "desc" ? "Sort descending, newest first" : "Sort ascending, oldest first"
                        }
                    >
                        <FontAwesomeIcon icon={sortDir === "desc" ? faArrowDownWideShort : faArrowUpShortWide} />
                    </button>
                </div>
            </div>

            {effectiveViewMode === "plan" ? (
                floorPlans === null ? (
                    <Skeleton height={320} borderRadius={14} />
                ) : (
                    <FloorPlanView
                        plans={floorPlans}
                        plants={filteredPlants.filter((p) => !p.is_archived)}
                        allPlants={plants}
                        timezone={timezone}
                        canEdit={canEditPlans}
                        canManage={canEditPlans}
                        selectedPlanId={selectedFloorPlanId}
                        onSelectPlan={setSelectedFloorPlanId}
                        onPlansChange={setFloorPlans}
                        onWater={handleWaterPlantIds}
                        placePlantId={planIntent?.place ? planIntent.plantId : null}
                        focusPlantId={planIntent && !planIntent.place ? planIntent.plantId : null}
                        key={planIntent ? `intent-${planIntent.plantId}` : "plan"}
                    />
                )
            ) : viewMode === "list" ? (
                <div className="list-view">
                    {loading
                        ? [...Array(8)].map((_, index) => (
                              <div key={`plant-row-skeleton-${index}`} className="list-row">
                                  <Skeleton width={56} height={56} borderRadius={10} />
                                  <div className="list-row-main">
                                      <Skeleton width="60%" />
                                      <Skeleton width="40%" />
                                  </div>
                              </div>
                          ))
                        : filteredPlants.map((plant) => {
                              const latestImage = [...(plant.images || [])].sort(
                                  (a, b) => new Date(b.uploaded_at).getTime() - new Date(a.uploaded_at).getTime(),
                              )[0];
                              const status = plant.is_archived ? null : wateringStatuses.get(plant.id);
                              return (
                                  <div
                                      key={plant.id}
                                      className={`list-row${plant.is_archived ? " archived" : ""}${
                                          dropTarget?.plantId === plant.id ? " drop-target-active" : ""
                                      }`}
                                      data-drop-plant-id={plant.is_archived ? undefined : plant.id}
                                      data-drop-plant-name={plant.name}
                                  >
                                      <Link to={`/plant/${plant.id}`} className="list-row-link">
                                          <img
                                              src={
                                                  latestImage
                                                      ? `/api/uploads/${latestImage.image_path}?size=thumb`
                                                      : "/placeholder-plant.webp"
                                              }
                                              alt={plant.name}
                                              className="list-row-thumb"
                                              loading="lazy"
                                          />
                                          <div className="list-row-main">
                                              <p className="list-row-title">
                                                  {plant.name || "Unknown"}
                                                  <small>#{plant.id}</small>
                                              </p>
                                              {plant.species && <p className="list-row-subtitle">{plant.species}</p>}
                                              <div className="list-row-meta">
                                                  <span>
                                                      <FontAwesomeIcon icon={faDroplet} />
                                                      {formatLastWateredShort(plant.last_watered, timezone)}
                                                  </span>
                                                  {status && (
                                                      <span
                                                          className={`watering-badge watering-badge--${wateringBadgeVariant(status)}`}
                                                      >
                                                          {formatWateringDue(status)}
                                                      </span>
                                                  )}
                                              </div>
                                          </div>
                                      </Link>
                                      {isLoggedIn && (
                                          <div className="list-row-actions">
                                              {plant.is_archived ? (
                                                  <button
                                                      className="list-row-btn list-row-btn--restore"
                                                      aria-label={`Restore ${plant.name}`}
                                                      onClick={() => {
                                                          setSelectedPlantToUnarchive(plant.id);
                                                          setArchiveModalOpen(true);
                                                      }}
                                                  >
                                                      <FontAwesomeIcon icon={faTrashCanArrowUp} />
                                                  </button>
                                              ) : (
                                                  <>
                                                      {isLoggedIn && (
                                                          <label
                                                              className="list-row-btn list-row-btn--upload"
                                                              aria-label={`Upload image for ${plant.name}`}
                                                          >
                                                              <FontAwesomeIcon icon={faUpload} />
                                                              <input
                                                                  type="file"
                                                                  accept="image/*"
                                                                  onChange={(e) => {
                                                                      handleUploadImageForPlant(plant.id, e);
                                                                      e.currentTarget.value = "";
                                                                  }}
                                                              />
                                                          </label>
                                                      )}
                                                      <button
                                                          className="list-row-btn list-row-btn--water"
                                                          aria-label={`Water ${plant.name}`}
                                                          onClick={() => handleWaterPlant(plant.id)}
                                                      >
                                                          <FontAwesomeIcon icon={faDroplet} />
                                                      </button>
                                                  </>
                                              )}
                                          </div>
                                      )}
                                  </div>
                              );
                          })}
                </div>
            ) : (
                <div className="plants-list">
                    {loading
                        ? [...Array(8)].map((_, index) => (
                              <div key={`plant-card-skeleton-${index}`} className="plant-card">
                                  <div className="plant-image-container all-plants">
                                      <Skeleton height="100%" width="100%" className="plant-image-skeleton" />
                                  </div>
                                  <div className="plant-card-text">
                                      <h3>
                                          <Skeleton width="70%" />
                                      </h3>
                                      <small>
                                          <Skeleton width={40} />
                                      </small>
                                      <p>
                                          <Skeleton width="80%" />
                                      </p>
                                      <p>
                                          <Skeleton width="90%" />
                                      </p>
                                  </div>
                              </div>
                          ))
                        : filteredPlants.map((plant) => {
                              const sortedImages = [...(plant.images || [])].sort(
                                  (a, b) => new Date(b.uploaded_at).getTime() - new Date(a.uploaded_at).getTime(),
                              );
                              const latestImage = sortedImages[0] || null;
                              const imageLoaded = loadedImages.has(plant.id);

                              const lastWateredText = plant.last_watered
                                  ? `Watered ${formatLastWateredShort(plant.last_watered, timezone)}`
                                  : "Not watered yet";
                              const status = plant.is_archived ? null : wateringStatuses.get(plant.id);
                              return (
                                  <div
                                      key={plant.id}
                                      className={`plant-card ${plant.is_archived ? "archived" : ""}${
                                          dropTarget?.plantId === plant.id ? " drop-target-active" : ""
                                      }`}
                                      data-drop-plant-id={plant.is_archived ? undefined : plant.id}
                                      data-drop-plant-name={plant.name}
                                  >
                                      <Link to={`/plant/${plant.id}`}>
                                          <div className="plant-image-container all-plants">
                                              {!imageLoaded && (
                                                  <Skeleton
                                                      height="100%"
                                                      width="100%"
                                                      baseColor="#444"
                                                      highlightColor="#666"
                                                      className="plant-image-skeleton"
                                                  />
                                              )}
                                              <img
                                                  {...(latestImage
                                                      ? previewSource(latestImage.image_path, imageQuality, CARD_WIDTH)
                                                      : { src: "/placeholder-plant.webp" })}
                                                  alt={plant.name}
                                                  className="plant-image"
                                                  loading="lazy"
                                                  style={{
                                                      visibility: imageLoaded ? "visible" : "hidden",
                                                      opacity: imageLoaded ? 1 : 0,
                                                  }}
                                                  onLoad={() => handleImageLoad(plant.id)}
                                                  onError={() => handleImageError(plant.id)}
                                              />
                                          </div>
                                          <div className="plant-card-text">
                                              <h3>{plant.name || "Unknown"}</h3>
                                              <p className="plant-card-species">{plant.species || "Unknown species"}</p>
                                              <p className="plant-card-watered">{lastWateredText}</p>
                                              {status && (
                                                  <p>
                                                      <span
                                                          className={`watering-badge watering-badge--${wateringBadgeVariant(status)}`}
                                                      >
                                                          {formatWateringDue(status)}
                                                      </span>
                                                  </p>
                                              )}
                                          </div>
                                      </Link>
                                      {!isLoggedIn ? null : !plant.is_archived ? (
                                          <div className="plant-buttons">
                                              {isLoggedIn && (
                                                  <>
                                                      <button
                                                          className="water-plant-btn"
                                                          aria-label={`Water ${plant.name}`}
                                                          onClick={() => handleWaterPlant(plant.id)}
                                                      >
                                                          <FontAwesomeIcon icon={faDroplet} />
                                                      </button>
                                                      <input
                                                          type="file"
                                                          onClick={(e) => (e.currentTarget.value = "")}
                                                          id={`file-upload-${plant.id}`}
                                                          className="file-input"
                                                          onChange={(e) => handleUploadImageForPlant(plant.id, e)}
                                                      />
                                                      <button
                                                          className="file-input-plant-btn"
                                                          aria-label={`Add a photo of ${plant.name}`}
                                                          onClick={() =>
                                                              document
                                                                  .getElementById(`file-upload-${plant.id}`)
                                                                  ?.click()
                                                          }
                                                      >
                                                          <FontAwesomeIcon icon={faUpload} />
                                                      </button>
                                                      {identificationEnabled && (
                                                          <button
                                                              aria-label={`Identify ${plant.name}`}
                                                              onClick={() => handleIdentifyExistingPlant(plant.id)}
                                                          >
                                                              <FontAwesomeIcon icon={faFingerprint} />
                                                          </button>
                                                      )}
                                                  </>
                                              )}
                                          </div>
                                      ) : (
                                          <div className="plant-buttons">
                                              {isLoggedIn && (
                                                  <button
                                                      className="archive-plant-btn"
                                                      onClick={() => {
                                                          setSelectedPlantToUnarchive(plant.id);
                                                          setArchiveModalOpen(true);
                                                      }}
                                                  >
                                                      <FontAwesomeIcon icon={faTrashCanArrowUp} />
                                                  </button>
                                              )}
                                          </div>
                                      )}
                                  </div>
                              );
                          })}
                </div>
            )}

            {modalOpen && (
                <div className="add-plant-modal" onClick={resetModal}>
                    <div className="add-plant-modal-content" onClick={(e) => e.stopPropagation()}>
                        <span className="close" onClick={resetModal}>
                            &times;
                        </span>
                        <h2>Add Plant</h2>
                        <input
                            type="text"
                            placeholder="Name"
                            value={newPlant.name}
                            onChange={(e) => setNewPlant({ ...newPlant, name: e.target.value })}
                        />
                        <input
                            type="text"
                            placeholder="Species"
                            value={newPlant.species}
                            onChange={(e) => setNewPlant({ ...newPlant, species: e.target.value })}
                        />
                        <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={365}
                            placeholder="Water every … days (optional)"
                            aria-label="Watering interval in days"
                            value={newPlantInterval}
                            onChange={(e) => setNewPlantInterval(e.target.value)}
                        />
                        <div
                            className="file-input-row"
                            onClick={() => fileInputRef.current?.click()}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    fileInputRef.current?.click();
                                }
                            }}
                        >
                            <span className="file-input-button">Browse…</span>
                            <span className={`file-input-name ${file ? "" : "is-empty"}`}>
                                {file
                                    ? `${file.name}${extraFiles.length ? ` + ${extraFiles.length} more` : ""}`
                                    : "No file selected"}
                            </span>
                            <input
                                ref={fileInputRef}
                                type="file"
                                onClick={(e) => (e.currentTarget.value = "")}
                                onChange={handleFileChange}
                                style={{ display: "none" }}
                            />
                        </div>
                        {file && identificationEnabled && (
                            <button className="modal-identify-button" onClick={handleIdentifyPlant}>
                                <FontAwesomeIcon icon={faFingerprint} /> Identify Plant
                            </button>
                        )}
                        {modalIdentifyResults && (
                            <ul className="identify-results-list">
                                {modalIdentifyResults.map((r, i) => (
                                    <li
                                        key={i}
                                        className="species-item"
                                        onClick={() => handleSelectSpecies(r.species, r.commonName)}
                                    >
                                        {/* Name & Percentage in the Same Row */}
                                        <div className="species-header">
                                            <div className="species-name">
                                                <strong>{r.species}</strong>
                                                <br />
                                                <span>{r.commonName || "No common name"}</span>
                                            </div>
                                            <div className="species-percentage">
                                                <span>{parseFloat(r.score).toFixed(2)}%</span>
                                            </div>
                                        </div>

                                        {/* Display related images below */}
                                        {Array.isArray(r.images) && r.images.length > 0 && (
                                            <div className="species-images">
                                                {r.images.map((imageUrl, i) => (
                                                    <div key={i} className="image-container">
                                                        <img
                                                            src={imageUrl}
                                                            alt={`Related ${r.species}`}
                                                            className="species-image"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setSelectedImage(imageUrl);
                                                            }}
                                                        />
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        )}
                        <div className="modal-buttons modal-plant-buttons">
                            <button className="modal-create-button" onClick={handleCreatePlant}>
                                <FontAwesomeIcon icon={faSeedling} /> Add Plant
                            </button>
                            <button className="modal-cancel-button" onClick={resetModal}>
                                <FontAwesomeIcon icon={faCircleXmark} /> Cancel
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {plantIdentifyResults && (
                <IdentifyResults
                    plantId={plantIdentifyResults.plantId}
                    results={plantIdentifyResults.results}
                    onSelectSpecies={handleSelectSpeciesForExistingPlant}
                    onClose={() => setPlantIdentifyResults(null)}
                />
            )}

            {/* Large image preview modal */}
            {selectedImage && (
                <div className="image-modal" onClick={() => setSelectedImage(null)}>
                    <div className="image-modal-content">
                        <img src={selectedImage} alt="Full-sized" />
                    </div>
                </div>
            )}

            {/* Archive Confirmation Modal */}
            {archiveModalOpen && (
                <div className="archive-plant-modal-overlay">
                    <div className="archive-plant-modal">
                        <p>Are you sure you want to restore this plant?</p>

                        <EditableDiv
                            value={unarchiveReason}
                            onSave={setUnarchiveReason}
                            onChange={setUnarchiveReason}
                            placeholder="e.g. Reason for restoration (optional)"
                            className="editable-div"
                        />

                        <div className="archive-plant-modal-buttons">
                            <button className="archive-plant-confirm" onClick={handleUnarchivePlant}>
                                <FontAwesomeIcon icon={faTrashCanArrowUp} /> Restore
                            </button>
                            <button className="archive-plant-cancel" onClick={() => setArchiveModalOpen(false)}>
                                <FontAwesomeIcon icon={faCircleXmark} /> Cancel
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
