import { useEffect, useRef, useState } from "react";
import { BrowserRouter as Router, Routes, Route, useLocation, Navigate } from "react-router-dom";
import Home from "./pages/Home";
import About from "./pages/About";
import Plants from "./pages/Plants";
import Locations from "./pages/Locations";
import LocationDetails from "./pages/LocationDetails";
import PlantDetails from "./pages/PlantDetails";
import Login from "./pages/Login";
import Manage from "./pages/Manage";
import OAuthAuthorize from "./pages/OAuthAuthorize";
import SitterPage from "./pages/SitterPage";
import Navbar from "./components/Navbar";
import ScrollToTopButton from "./components/ScrollToTopButton";
import LoadingOverlay from "./components/LoadingOverlay";
import { useBusyOverlay } from "./services/busyOverlay";
import BottomNav from "./components/BottomNav";
import { ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ShareProvider, useShare } from "./context/ShareContext";
import { ConfigProvider, useConfig } from "./context/ConfigContext";
import { usePullToRefresh } from "./hooks/usePullToRefresh";
import { ProtectedRoute } from "./components/Protection";
import AuthSplash from "./components/AuthSplash";
import ErrorBoundary from "./components/ErrorBoundary";
import OfflineBanner from "./components/OfflineBanner";
import { takeStartPagePath } from "./config/startPage";

// "/" opens the start page chosen under Manage → Customize the first time per page load.
function StartPage({ showLocations }: { showLocations: boolean }) {
    const [target] = useState(() => takeStartPagePath(showLocations));
    return target === "/" ? <Home /> : <Navigate to={target} replace />;
}

function AppLayout() {
    const config = useConfig();
    const authMode = config.authMode;
    const showProtectedView = config.showProtectedView;
    const showLocations = config.enableLocations;
    const { loading, isLoggedIn } = useAuth();
    const { isShareAccess, shareLoading } = useShare();
    const location = useLocation();
    const ref = useRef<HTMLDivElement>(null);
    const isAuthEnabled = authMode === "oidc" || authMode === "local";
    const isManageRoute = location.pathname.startsWith("/manage");
    // The MCP consent page handles a missing login itself (it offers the sign-in).
    const isSelfGuardedRoute = location.pathname === "/login" || location.pathname === "/oauth/authorize";
    const protectCurrentRoute = (showProtectedView || isManageRoute) && !isSelfGuardedRoute;
    const shouldShowProtectedSplash =
        isAuthEnabled && protectCurrentRoute && !isShareAccess && (loading || shareLoading || !isLoggedIn);

    const { refreshing, setRefreshing } = usePullToRefresh(ref, () => {
        setTimeout(() => {
            window.location.reload();
            setRefreshing(false);
        }, 1500);
    });

    // Move focus to main content on route change for keyboard/screen reader users
    useEffect(() => {
        const mainContent = document.getElementById("main-content");
        if (mainContent) {
            mainContent.focus({ preventScroll: true });
        }
    }, [location.pathname]);

    const busy = useBusyOverlay();

    if (shouldShowProtectedSplash) {
        return <AuthSplash />;
    }

    return (
        <>
            <OfflineBanner />
            <a href="#main-content" className="skip-to-content">
                Skip to content
            </a>
            <Navbar />
            <div ref={ref} style={{ position: "relative" }}>
                <div id="pull-indicator" className="pull-indicator" style={{ transform: "translateY(-100%)" }}>
                    {!refreshing ? <div className="arrow">↓</div> : <div className="spinner" />}
                </div>
                <main id="main-content" tabIndex={-1}>
                    <ErrorBoundary>
                        <Routes>
                            <Route
                                path="/"
                                element={
                                    <ProtectedRoute>
                                        <StartPage showLocations={showLocations} />
                                    </ProtectedRoute>
                                }
                            />
                            <Route
                                path="/about"
                                element={
                                    <ProtectedRoute>
                                        <About />
                                    </ProtectedRoute>
                                }
                            />
                            <Route
                                path="/plants"
                                element={
                                    <ProtectedRoute>
                                        <Plants />
                                    </ProtectedRoute>
                                }
                            />
                            {showLocations && (
                                <Route
                                    path="/locations"
                                    element={
                                        <ProtectedRoute>
                                            <Locations />
                                        </ProtectedRoute>
                                    }
                                />
                            )}
                            {showLocations && (
                                <Route
                                    path="/location/:locationId"
                                    element={
                                        <ProtectedRoute>
                                            <LocationDetails />
                                        </ProtectedRoute>
                                    }
                                />
                            )}
                            <Route
                                path="/plant/:plantId"
                                element={
                                    <ProtectedRoute>
                                        <PlantDetails />
                                    </ProtectedRoute>
                                }
                            />
                            {authMode !== "no" && <Route path="/login" element={<Login />} />}
                            {config.mcpEnabled && config.mcpAuth === "builtin" && (
                                <Route path="/oauth/authorize" element={<OAuthAuthorize />} />
                            )}
                            <Route
                                path="/manage"
                                element={
                                    <ProtectedRoute enforceAuth>
                                        <Manage />
                                    </ProtectedRoute>
                                }
                            />
                        </Routes>
                    </ErrorBoundary>
                    <ToastContainer
                        position="bottom-right"
                        autoClose={3000}
                        hideProgressBar={false}
                        newestOnTop={false}
                        closeOnClick
                        rtl={false}
                        pauseOnFocusLoss
                        draggable
                        pauseOnHover
                    />
                </main>
            </div>
            <ScrollToTopButton />
            <BottomNav />
            {busy && <LoadingOverlay title={busy.title} message={busy.message} />}
        </>
    );
}

function AppShell() {
    return (
        <Router>
            <AppLayout />
        </Router>
    );
}

// A plant sitter's link (/sitter/<token>) is its own page: no account, so none of the app's
// sign-in, share-link or navigation machinery runs (OIDC would otherwise send them to a login).
const sitterToken = (): string | null => {
    const match = window.location.pathname.match(/^\/sitter\/([A-Za-z0-9_-]+)\/?$/);
    return match ? match[1] : null;
};

export default function App() {
    const token = sitterToken();
    if (token) {
        return (
            <ConfigProvider>
                <SitterPage token={token} />
            </ConfigProvider>
        );
    }
    return (
        <ConfigProvider>
            <AuthProvider>
                <ShareProvider>
                    <AppShell />
                </ShareProvider>
            </AuthProvider>
        </ConfigProvider>
    );
}
