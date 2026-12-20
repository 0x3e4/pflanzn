import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import WaterAmount from "../components/WaterAmount";

describe("WaterAmount", () => {
    it("shows the amount by name with as many filled drops as it is large", () => {
        const { container } = render(<WaterAmount amount="moderate" />);
        expect(screen.getByText("Moderate")).toBeInTheDocument();
        expect(screen.getByTitle("Give it moderate water")).toBeInTheDocument();
        expect(container.querySelectorAll(".water-amount-drops svg")).toHaveLength(3);
        expect(container.querySelectorAll(".water-amount-drops svg.is-on")).toHaveLength(2);
    });

    it("renders nothing when no amount is set", () => {
        const { container } = render(<WaterAmount amount={null} />);
        expect(container).toBeEmptyDOMElement();
    });
});
