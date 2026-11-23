import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Login from "../pages/Login";

const mockLogin = vi.fn();
const mockNavigate = vi.fn();
let authMode = "local";

vi.mock("../context/AuthContext", () => ({ useAuth: () => ({ login: mockLogin }) }));
vi.mock("../context/ConfigContext", () => ({ useConfig: () => ({ authMode, oidcName: "Authentik" }) }));
vi.mock("react-router-dom", async (importOriginal) => ({
    ...(await importOriginal<typeof import("react-router-dom")>()),
    useNavigate: () => mockNavigate,
}));

const renderLogin = (path = "/login") =>
    render(
        <MemoryRouter initialEntries={[path]}>
            <Login />
        </MemoryRouter>,
    );

describe("Login", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        authMode = "local";
    });

    it("has labelled fields that password managers can fill", () => {
        renderLogin();
        expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
        expect(screen.getByLabelText("Username")).toHaveAttribute("autocomplete", "username");
        expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", "current-password");
    });

    it("shows and hides the password", () => {
        renderLogin();
        const toggle = screen.getByRole("button", { name: "Show password" });
        expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password");
        fireEvent.click(toggle);
        expect(toggle).toHaveAttribute("aria-pressed", "true");
        expect(screen.getByLabelText("Password")).toHaveAttribute("type", "text");
    });

    it("signs in and goes on to ?next", async () => {
        mockLogin.mockResolvedValue(undefined);
        renderLogin("/login?next=/oauth/authorize");
        fireEvent.change(screen.getByLabelText("Username"), { target: { value: "rafi" } });
        fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
        fireEvent.click(screen.getByRole("button", { name: /Sign in/ }));
        expect(screen.getByRole("button", { name: /Signing in/ })).toBeDisabled();
        await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/oauth/authorize"));
        expect(mockLogin).toHaveBeenCalledWith("rafi", "secret");
    });

    it("shows a failed sign-in next to the form", async () => {
        mockLogin.mockRejectedValue(new Error("Invalid credentials or login failed."));
        renderLogin();
        fireEvent.change(screen.getByLabelText("Username"), { target: { value: "rafi" } });
        fireEvent.change(screen.getByLabelText("Password"), { target: { value: "nope" } });
        fireEvent.submit(screen.getByRole("form", { name: "Sign in" }));
        expect(await screen.findByRole("alert")).toHaveTextContent(/invalid|failed/i);
        expect(screen.getByRole("button", { name: /Sign in/ })).toBeEnabled();
    });

    it("warns about Caps Lock in the password field", () => {
        renderLogin();
        const password = screen.getByLabelText("Password");
        fireEvent.keyUp(password, { key: "A", modifierCapsLock: true });
        expect(screen.getByText("Caps Lock is on")).toBeInTheDocument();
    });

    it("explains a refused single sign-on", () => {
        authMode = "oidc";
        renderLogin("/login?error=email_unverified");
        expect(screen.getByRole("alert")).toHaveTextContent("not verified");
        expect(screen.getByRole("button", { name: "Continue with Authentik" })).toBeInTheDocument();
    });
});
