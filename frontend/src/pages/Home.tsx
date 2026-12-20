import { useEffect, useState } from "react";
import { DateTime } from "luxon";
import { Plant } from "../types/Plant";
import { fertilizePlant, fetchPlants, snoozeWatering, waterPlant } from "../services/PlantService";
import { fetchStatistics } from "../services/StatisticService";
import { extractErrorMessage } from "../services/apiClient";
import {
    formatFertilizingDue,
    formatWateringDue,
    getFertilizingStatus,
    getWateringStatus,
    wateringBadgeVariant,
    WateringStatus,
} from "../services/wateringSchedule";
import "../styles/home.css";
import { toast } from "react-toastify";
import Skeleton from "react-loading-skeleton";
import "react-loading-skeleton/dist/skeleton.css";
import { Link } from "react-router-dom";
import { useConfig } from "../context/ConfigContext";
import { useAuth } from "../context/AuthContext";
import { useShare } from "../context/ShareContext";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faClock, faDroplet, faSeedling } from "@fortawesome/free-solid-svg-icons";
import { HomeAreas, HomeLately, HomeReminders, HomeRhythm } from "../components/HomeExtras";
import { relativeDay } from "../services/dates";
import { useUiPreferences } from "../hooks/useUiPreferences";
import { HomeSection } from "../config/uiPreferences";
import WaterAmount from "../components/WaterAmount";
import MoistureChip from "../components/MoistureChip";

type HomeOverview = {
    active: number;
    identified: number;
    species: number;
    totalWaterings: number;
    totalFertilizings: number;
    totalPhotos: number;
};

type ScheduledPlant = { plant: Plant; status: WateringStatus };

const RECENT_PHOTOS = 4;
const COMING_UP = 4;

const thumb = (plant: Plant, size: "thumb" | "medium") => {
    const latest = [...(plant.images || [])].sort(
        (a, b) => new Date(b.uploaded_at).getTime() - new Date(a.uploaded_at).getTime(),
    )[0];
    return latest ? `/api/uploads/${latest.image_path}?size=${size}` : null;
};

export default function Home() {
    const { tz: timezone, locale, authMode } = useConfig();
    const { isLoggedIn } = useAuth();
    const { isShareAccess } = useShare();
    const canWater = !isShareAccess && (authMode === "no" || isLoggedIn);
    const { homeHidden, imageQuality } = useUiPreferences();
    // Sections can be hidden under Manage → Customize.
    const shows = (section: HomeSection) => !homeHidden.includes(section);
    const [plants, setPlants] = useState<Plant[]>([]);
    const [loadingPlants, setLoadingPlants] = useState(true);
    const [watering, setWatering] = useState<Set<number>>(() => new Set());
    const [fertilizing, setFertilizing] = useState<Set<number>>(() => new Set());
    const [overview, setOverview] = useState<HomeOverview>({
        active: 0,
        identified: 0,
        species: 0,
        totalWaterings: 0,
        totalFertilizings: 0,
        totalPhotos: 0,
    });

    useEffect(() => {
        let cancelled = false;
        Promise.all([fetchPlants(), fetchStatistics().catch(() => null)])
            .then(([data, stats]) => {
                if (cancelled) return;
                const active = data.filter((plant) => !plant.is_archived);
                setPlants(active);
                setOverview({
                    active: active.length,
                    identified: stats?.identificationsCount ?? 0,
                    species: new Set(active.map((plant) => plant.species ?? "Unknown")).size,
                    totalWaterings: data.reduce(
                        (sum, plant) => sum + (plant.watering_count ?? plant.waterings?.length ?? 0),
                        0,
                    ),
                    totalFertilizings: data.reduce(
                        (sum, plant) => sum + (plant.fertilizing_count ?? plant.fertilizings?.length ?? 0),
                        0,
                    ),
                    totalPhotos: data.reduce((sum, plant) => sum + (plant.images?.length ?? 0), 0),
                });
            })
            .catch(() => !cancelled && toast.error("Failed to fetch plants."))
            .finally(() => !cancelled && setLoadingPlants(false));
        return () => {
            cancelled = true;
        };
    }, []);

    const scheduled: ScheduledPlant[] = plants
        .map((plant) => ({ plant, status: getWateringStatus(plant, timezone) }))
        .filter((entry): entry is ScheduledPlant => entry.status !== null)
        .sort((a, b) => a.status.daysUntilDue - b.status.daysUntilDue);
    const due = scheduled.filter((entry) => entry.status.needsWater);
    const comingUp = scheduled.filter((entry) => !entry.status.needsWater).slice(0, COMING_UP);
    // Fertilizer due (paused in winter unless the plant says otherwise), most overdue first.
    const fertilize = plants
        .map((plant) => ({ plant, status: getFertilizingStatus(plant, timezone) }))
        .filter((entry) => entry.status?.needsFertilizer)
        .sort((a, b) => (a.status?.daysUntilDue ?? 0) - (b.status?.daysUntilDue ?? 0));
    const recent = plants
        .filter((plant) => plant.images?.length)
        .map((plant) => ({ plant, at: Math.max(...plant.images.map((img) => new Date(img.uploaded_at).getTime())) }))
        .sort((a, b) => b.at - a.at)
        .slice(0, RECENT_PHOTOS);

    // The row leaves the list once watered: that is the confirmation, no toast.
    const handleWater = async (plantIds: number[]) => {
        const nowUTC = DateTime.now().toUTC().toISO({ includeOffset: false });
        const nowLocal = DateTime.now().setZone(timezone).toISO({ includeOffset: false });
        setWatering((current) => new Set([...current, ...plantIds]));
        try {
            for (const plantId of plantIds) {
                await waterPlant(plantId, { watered_at: nowUTC ?? undefined });
                setPlants((current) =>
                    current.map((plant) =>
                        plant.id === plantId ? { ...plant, last_watered: nowLocal as unknown as Date } : plant,
                    ),
                );
                // Count each one as it lands, so a failure halfway through doesn't lose the ones that worked.
                setOverview((current) => ({ ...current, totalWaterings: current.totalWaterings + 1 }));
            }
        } catch (err) {
            toast.error(extractErrorMessage(err, "Failed to water plants."));
        } finally {
            setWatering((current) => new Set([...current].filter((id) => !plantIds.includes(id))));
        }
    };

    // "Soil still moist": the row moves to Coming up as due tomorrow.
    const handleSnooze = async (plant: Plant) => {
        setWatering((current) => new Set([...current, plant.id]));
        try {
            const updated = await snoozeWatering(plant.id, 1);
            setPlants((current) =>
                current.map((p) =>
                    p.id === plant.id ? { ...p, watering_snoozed_until: updated.watering_snoozed_until ?? null } : p,
                ),
            );
            toast.info(`${plant.name}: asking again tomorrow`);
        } catch (err) {
            toast.error(extractErrorMessage(err, "Couldn't postpone the watering."));
        } finally {
            setWatering((current) => new Set([...current].filter((id) => id !== plant.id)));
        }
    };

    const handleFertilize = async (plant: Plant) => {
        const nowUTC = DateTime.now().toUTC().toISO({ includeOffset: false });
        const nowLocal = DateTime.now().setZone(timezone).toISO({ includeOffset: false });
        setFertilizing((current) => new Set([...current, plant.id]));
        try {
            await fertilizePlant(plant.id, { fertilized_at: nowUTC ?? undefined });
            setPlants((current) =>
                current.map((p) => (p.id === plant.id ? { ...p, last_fertilized: nowLocal as unknown as Date } : p)),
            );
            setOverview((current) => ({ ...current, totalFertilizings: current.totalFertilizings + 1 }));
        } catch (err) {
            toast.error(extractErrorMessage(err, "Failed to log fertilizing."));
        } finally {
            setFertilizing((current) => new Set([...current].filter((id) => id !== plant.id)));
        }
    };

    const today = DateTime.now()
        .setZone(timezone)
        .setLocale(locale || "en")
        .toLocaleString({
            weekday: "long",
            day: "numeric",
            month: "long",
        });
    const heading =
        due.length > 0
            ? `${due.length} ${due.length === 1 ? "plant needs" : "plants need"} water`
            : scheduled.length > 0
              ? "Every plant is watered"
              : "Your plants";

    const showComingUp = shows("comingUp") && comingUp.length > 0;
    const hasSide = showComingUp || shows("reminders");
    const showMoreSide = shows("rhythm") || shows("areas");

    const figures: [number, string][] = [
        [overview.active, "plants"],
        [overview.species, "species"],
        [overview.identified, "identified"],
        [overview.totalWaterings, "waterings"],
        [overview.totalFertilizings, "fertilizings"],
        [overview.totalPhotos, "photos"],
    ];

    return (
        <div className="container home-container">
            <section className="home-today" aria-labelledby="home-heading">
                <div className="home-today-head">
                    <div>
                        <p className="home-date">{loadingPlants ? <Skeleton width={160} /> : today}</p>
                        <h1 id="home-heading">{loadingPlants ? <Skeleton width={320} /> : heading}</h1>
                    </div>
                    {!loadingPlants &&
                        (canWater && due.length > 1 ? (
                            <button
                                type="button"
                                className="home-water-all"
                                onClick={() => handleWater(due.map((entry) => entry.plant.id))}
                                disabled={watering.size > 0}
                            >
                                <FontAwesomeIcon icon={faDroplet} /> Water all {due.length}
                            </button>
                        ) : (
                            <Link to="/plants" className="home-cta primary">
                                Open my plants
                            </Link>
                        ))}
                </div>

                <div className={`home-today-grid${hasSide ? "" : " home-today-grid--no-side"}`}>
                    <div className="home-due">
                        {loadingPlants ? (
                            [...Array(3)].map((_, i) => <Skeleton key={i} height={64} borderRadius={10} />)
                        ) : due.length > 0 ? (
                            <ul className="home-due-list">
                                {due.map(({ plant, status }) => {
                                    const src = thumb(plant, "thumb");
                                    return (
                                        <li key={plant.id} className="home-due-row">
                                            <Link to={`/plant/${plant.id}`} className="home-due-plant">
                                                {src ? (
                                                    <img src={src} alt="" className="home-due-thumb" />
                                                ) : (
                                                    <span
                                                        className="home-due-thumb home-due-initial"
                                                        aria-hidden="true"
                                                    >
                                                        {plant.name.charAt(0)}
                                                    </span>
                                                )}
                                                <span className="home-due-names">
                                                    <span className="home-due-name">{plant.name}</span>
                                                    {plant.species && (
                                                        <span className="home-due-species">{plant.species}</span>
                                                    )}
                                                </span>
                                            </Link>
                                            <span className="home-due-status">
                                                <span
                                                    className={`home-due-pill${status.daysUntilDue < 0 ? " home-due-pill--overdue" : ""}`}
                                                >
                                                    {formatWateringDue(status)}
                                                </span>
                                                <MoistureChip status={status} />
                                                <WaterAmount amount={plant.watering_amount} />
                                            </span>
                                            {canWater && (
                                                <span className="home-due-actions">
                                                    <button
                                                        type="button"
                                                        className="home-due-later"
                                                        onClick={() => handleSnooze(plant)}
                                                        disabled={watering.has(plant.id)}
                                                        aria-label={`Soil of ${plant.name} still moist: ask tomorrow`}
                                                        title="Soil still moist? Ask tomorrow"
                                                    >
                                                        <FontAwesomeIcon icon={faClock} />
                                                        <span className="home-due-later-text">Tomorrow</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="home-due-water"
                                                        onClick={() => handleWater([plant.id])}
                                                        disabled={watering.has(plant.id)}
                                                        aria-label={`Water ${plant.name}`}
                                                    >
                                                        <FontAwesomeIcon icon={faDroplet} /> Water
                                                    </button>
                                                </span>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        ) : (
                            <div className="home-due-empty">
                                <p>
                                    {scheduled.length > 0
                                        ? "Nothing to water today."
                                        : "Set a watering interval on a plant and it shows up here when it is due."}
                                </p>
                                <Link to="/plants">Open my plants</Link>
                            </div>
                        )}
                        {!loadingPlants && fertilize.length > 0 && (
                            <section className="home-fertilize" aria-labelledby="home-fertilize">
                                <h2 id="home-fertilize">
                                    <FontAwesomeIcon icon={faSeedling} aria-hidden="true" /> Fertilizer due
                                </h2>
                                <ul className="home-due-list">
                                    {fertilize.map(({ plant, status }) => (
                                        <li key={plant.id} className="home-due-row home-fertilize-row">
                                            <Link to={`/plant/${plant.id}`} className="home-due-plant">
                                                <span className="home-due-names">
                                                    <span className="home-due-name">{plant.name}</span>
                                                    {status && (
                                                        <span className="home-due-species">
                                                            {formatFertilizingDue(status)}
                                                        </span>
                                                    )}
                                                </span>
                                            </Link>
                                            {canWater && (
                                                <button
                                                    type="button"
                                                    className="home-fertilize-btn"
                                                    onClick={() => handleFertilize(plant)}
                                                    disabled={fertilizing.has(plant.id)}
                                                    aria-label={`Fertilize ${plant.name}`}
                                                >
                                                    <FontAwesomeIcon icon={faSeedling} /> Fertilize
                                                </button>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        )}
                    </div>

                    {hasSide && (
                        <aside className="home-side">
                            {showComingUp && (
                                <section className="home-coming-up" aria-labelledby="home-coming-up">
                                    <h2 id="home-coming-up">Coming up</h2>
                                    <ul>
                                        {comingUp.map(({ plant, status }) => (
                                            <li key={plant.id}>
                                                <Link to={`/plant/${plant.id}`}>{plant.name}</Link>
                                                {status.snoozed && (
                                                    <FontAwesomeIcon
                                                        icon={faClock}
                                                        className="home-when-snoozed"
                                                        title="Postponed: soil still moist"
                                                    />
                                                )}
                                                <span
                                                    className={`home-when home-when--${wateringBadgeVariant(status)}`}
                                                >
                                                    {formatWateringDue(status)}
                                                </span>
                                            </li>
                                        ))}
                                    </ul>
                                </section>
                            )}
                            {shows("reminders") && <HomeReminders timezone={timezone} locale={locale} />}
                        </aside>
                    )}

                    {shows("figures") && (
                        <dl className="home-figures">
                            {figures.map(([value, label]) => (
                                <div key={label}>
                                    <dt>{label}</dt>
                                    <dd>{loadingPlants ? <Skeleton width={40} /> : value}</dd>
                                </div>
                            ))}
                        </dl>
                    )}
                </div>
            </section>

            {shows("recent") && (loadingPlants || recent.length > 0) && (
                <section className="home-recent" aria-labelledby="home-recent">
                    <h2 id="home-recent">Recently photographed</h2>
                    <div className="home-recent-grid">
                        {loadingPlants
                            ? [...Array(RECENT_PHOTOS)].map((_, i) => (
                                  <Skeleton key={i} height={180} borderRadius={12} />
                              ))
                            : recent.map(({ plant, at }) => (
                                  <Link key={plant.id} to={`/plant/${plant.id}`} className="home-recent-item">
                                      <span className="home-recent-frame">
                                          <img
                                              src={thumb(plant, imageQuality === "saver" ? "thumb" : "medium") ?? ""}
                                              alt={plant.name}
                                              className="home-plant-image"
                                          />
                                      </span>
                                      <span>
                                          {plant.name}, {relativeDay(DateTime.fromMillis(at).setZone(timezone))}
                                      </span>
                                  </Link>
                              ))}
                    </div>
                </section>
            )}

            {/* Below the photos: what happened lately, the care rhythm and the areas (tags). */}
            {plants.length > 0 && (shows("lately") || showMoreSide) && (
                <div className={`home-more${shows("lately") && showMoreSide ? "" : " home-more--single"}`}>
                    {shows("lately") && <HomeLately timezone={timezone} locale={locale} />}
                    {showMoreSide && (
                        <div className="home-more-side">
                            {shows("rhythm") && <HomeRhythm locale={locale} />}
                            {shows("areas") && <HomeAreas plants={plants} timezone={timezone} />}
                        </div>
                    )}
                </div>
            )}

            {shows("recent") && recent.length === 0 && !loadingPlants && (
                <section className="home-empty-state">
                    <h2>No plant photos yet</h2>
                    <p>Add a photo to a plant and it shows up here.</p>
                    <Link to="/plants" className="home-cta primary">
                        Go to Plants
                    </Link>
                </section>
            )}
        </div>
    );
}
