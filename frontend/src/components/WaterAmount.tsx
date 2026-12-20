import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faDroplet } from "@fortawesome/free-solid-svg-icons";
import { amountLabel, amountPhrase, WATERING_AMOUNTS } from "../services/wateringAmount";

/** A plant's usual amount per watering: one to three drops and the word ("Plenty"). Nothing when none is set. */
export default function WaterAmount({ amount, className = "" }: { amount: string | null | undefined; className?: string }) {
    const label = amountLabel(amount);
    if (!label) return null;
    const drops = WATERING_AMOUNTS.findIndex((a) => a.value === amount) + 1;
    return (
        <span className={`water-amount ${className}`.trim()} title={`Give it ${amountPhrase(amount)}`}>
            <span className="water-amount-drops" aria-hidden="true">
                {WATERING_AMOUNTS.map((a, i) => (
                    <FontAwesomeIcon key={a.value} icon={faDroplet} className={i < drops ? "is-on" : undefined} />
                ))}
            </span>
            <span>{label}</span>
        </span>
    );
}
