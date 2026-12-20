import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faDroplet } from "@fortawesome/free-solid-svg-icons";
import { WateringStatus } from "../services/wateringSchedule";
import "../styles/soilSensor.css";

/** The soil sensor's fresh reading next to the due badge; nothing without one. */
const MoistureChip = ({ status }: { status: WateringStatus | null }) => {
    if (status?.moisture === undefined) return null;
    const dry = status.sensor === "dry";
    return (
        <span
            className={`moisture-chip${dry ? " moisture-chip--dry" : ""}`}
            title={`Soil moisture ${Math.round(status.moisture)} % (sensor)`}
        >
            <FontAwesomeIcon icon={faDroplet} aria-hidden="true" />
            {Math.round(status.moisture)} %
        </span>
    );
};

export default MoistureChip;
