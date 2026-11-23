import React, { useId, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useConfig } from "../context/ConfigContext";
import { toast } from "react-toastify";
import { useNavigate, useSearchParams } from "react-router-dom";
import { extractErrorMessage } from "../services/apiClient";
import { oidcLoginUrl, safeNextPath } from "../services/authRedirect";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
    faCalendarCheck,
    faDroplet,
    faEye,
    faEyeSlash,
    faImages,
    faRightToBracket,
} from "@fortawesome/free-solid-svg-icons";
import "../styles/login.css";

const OIDC_ERROR_MESSAGES: Record<string, string> = {
    auth_failed: "Sign-in failed. Please try again.",
    email_unverified:
        "Your email address is not verified by your identity provider. Ask an administrator to verify it.",
};

const HIGHLIGHTS = [
    { icon: faDroplet, text: "Know which plants need water today" },
    { icon: faImages, text: "Photos and notes that show how each plant grows" },
    { icon: faCalendarCheck, text: "Reminders for fertilizing, repotting and the rest" },
];

const Login: React.FC = () => {
    const { login } = useAuth();
    const navigate = useNavigate();
    const { authMode, oidcName: configOidcName } = useConfig();
    const oidcName = configOidcName || "SSO";
    const ids = useId();

    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [showPassword, setShowPassword] = useState(false);
    const [capsLock, setCapsLock] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [searchParams] = useSearchParams();
    // Set by pages that need a login first, e.g. the MCP consent page.
    const next = safeNextPath(searchParams.get("next"));
    // The OIDC callback redirects here with ?error=<code> when sign-in is refused.
    const oidcErrorCode = searchParams.get("error");
    const oidcError = oidcErrorCode ? (OIDC_ERROR_MESSAGES[oidcErrorCode] ?? OIDC_ERROR_MESSAGES.auth_failed) : null;
    const shownError = error ?? oidcError;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (submitting) return;
        setSubmitting(true);
        setError(null);
        try {
            await login(username, password);
            toast.success("Login successful!");
            // Without a ?next, "/" leads to the start page chosen under Manage → Customize.
            navigate(next ?? "/");
        } catch (err) {
            // Surfaces the lockout message (429) as well as plain bad credentials.
            setError(extractErrorMessage(err, "Invalid credentials or login failed."));
            setSubmitting(false);
        }
    };

    const trackCapsLock = (e: React.KeyboardEvent<HTMLInputElement>) => setCapsLock(e.getModifierState("CapsLock"));

    if (authMode === "no") return null;

    return (
        <div className="login-container">
            <div className="login-card">
                <section className="login-brand" aria-label="About Pflanzn">
                    <img src="/logo_transparent.png" alt="" className="login-brand-logo" width={72} height={72} />
                    <p className="login-brand-name">Pflanzn</p>
                    <p className="login-brand-tagline">Your plants, their care and their story, in one place.</p>
                    <ul className="login-highlights">
                        {HIGHLIGHTS.map((item) => (
                            <li key={item.text}>
                                <FontAwesomeIcon icon={item.icon} aria-hidden="true" />
                                <span>{item.text}</span>
                            </li>
                        ))}
                    </ul>
                </section>

                <section className="login-panel" aria-labelledby={`${ids}-title`}>
                    <h1 id={`${ids}-title`}>Sign in</h1>
                    <p className="login-subtitle">
                        {next ? "Sign in to continue where you were going." : "Welcome back to your collection."}
                    </p>

                    {authMode === "local" && (
                        <form className="login-form" onSubmit={handleSubmit} aria-labelledby={`${ids}-title`}>
                            <div className="login-field">
                                <label htmlFor={`${ids}-username`}>Username</label>
                                <input
                                    id={`${ids}-username`}
                                    name="username"
                                    value={username}
                                    onChange={(e) => setUsername(e.target.value)}
                                    autoComplete="username"
                                    autoCapitalize="none"
                                    autoCorrect="off"
                                    spellCheck={false}
                                    enterKeyHint="next"
                                    required
                                    autoFocus
                                />
                            </div>
                            <div className="login-field">
                                <label htmlFor={`${ids}-password`}>Password</label>
                                <div className="login-password">
                                    <input
                                        id={`${ids}-password`}
                                        name="password"
                                        type={showPassword ? "text" : "password"}
                                        value={password}
                                        onChange={(e) => setPassword(e.target.value)}
                                        onKeyDown={trackCapsLock}
                                        onKeyUp={trackCapsLock}
                                        onBlur={() => setCapsLock(false)}
                                        autoComplete="current-password"
                                        enterKeyHint="go"
                                        aria-describedby={capsLock ? `${ids}-caps` : undefined}
                                        required
                                    />
                                    <button
                                        type="button"
                                        className="login-password-toggle"
                                        onClick={() => setShowPassword(!showPassword)}
                                        aria-pressed={showPassword}
                                        aria-label="Show password"
                                        title={showPassword ? "Hide password" : "Show password"}
                                    >
                                        <FontAwesomeIcon icon={showPassword ? faEyeSlash : faEye} />
                                    </button>
                                </div>
                                {capsLock && (
                                    <span id={`${ids}-caps`} className="login-hint" aria-live="polite">
                                        Caps Lock is on
                                    </span>
                                )}
                            </div>

                            {shownError && (
                                <p className="login-error" role="alert">
                                    {shownError}
                                </p>
                            )}

                            <button type="submit" className="login-submit" disabled={submitting}>
                                <FontAwesomeIcon icon={faRightToBracket} />
                                {submitting ? "Signing in…" : "Sign in"}
                            </button>
                        </form>
                    )}

                    {authMode === "oidc" && (
                        <>
                            {shownError && (
                                <p className="login-error" role="alert">
                                    {shownError}
                                </p>
                            )}
                            <button
                                type="button"
                                onClick={() => (window.location.href = oidcLoginUrl(next))}
                                className="login-submit"
                            >
                                <FontAwesomeIcon icon={faRightToBracket} /> Continue with {oidcName}
                            </button>
                            <p className="login-hint login-oidc-note">
                                You sign in at {oidcName} and come straight back here.
                            </p>
                        </>
                    )}
                </section>
            </div>
        </div>
    );
};

export default Login;
