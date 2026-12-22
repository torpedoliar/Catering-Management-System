import { BrowserRouter, Routes, Route, Navigate, Outlet, useNavigate } from 'react-router-dom';
import { lazy, Suspense, useEffect } from 'react';
import { useToasterStore, toast } from 'react-hot-toast';
import { MotionConfig } from 'framer-motion';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { SSEProvider } from './contexts/SSEContext';
import { AppToaster } from './components/ui/toastStyle';
import { UpdatePrompt } from './components/UpdatePrompt';

// Eager loaded pages (need to be available immediately)
import LoginPage from './pages/LoginPage';
import KioskPage from './pages/KioskPage';
import OrderPage from './pages/OrderPage';
import HistoryPage from './pages/HistoryPage';
import SettingsPage from './pages/SettingsPage';
import AboutPage from './pages/AboutPage';
import TermsPage from './pages/TermsPage';
import FoodMenuPage from './pages/FoodMenuPage';

// Lazy loaded admin pages (code splitting for better performance)
const DashboardPage = lazy(() => import('./pages/admin/DashboardPage'));
const ShiftConfigPage = lazy(() => import('./pages/admin/ShiftConfigPage'));
const UserManagementPage = lazy(() => import('./pages/admin/UserManagementPage'));
const CompanyManagementPage = lazy(() => import('./pages/admin/CompanyManagementPage'));
const BlacklistPage = lazy(() => import('./pages/admin/BlacklistPage'));
const ExportPage = lazy(() => import('./pages/admin/ExportPage'));
const CalendarPage = lazy(() => import('./pages/admin/CalendarPage'));
const TimeSettingsPage = lazy(() => import('./pages/admin/TimeSettingsPage'));
const AuditLogPage = lazy(() => import('./pages/admin/AuditLogPage'));
const MessagesPage = lazy(() => import('./pages/admin/MessagesPage'));
const CostAnalysisPage = lazy(() => import('./pages/admin/CostAnalysisPage'));
const AnnouncementPage = lazy(() => import('./pages/admin/AnnouncementPage'));
const UserAgreementPage = lazy(() => import('./pages/admin/UserAgreementPage'));
const EmailSettingsPage = lazy(() => import('./pages/admin/EmailSettingsPage'));
const OrderListPage = lazy(() => import('./pages/admin/OrderListPage'));
const PerformancePage = lazy(() => import('./pages/admin/PerformancePage'));
const BackupRestorePage = lazy(() => import('./pages/admin/BackupRestorePage'));
const UptimeHistoryPage = lazy(() => import('./pages/admin/UptimeHistoryPage'));
const UpdatePage = lazy(() => import('./pages/admin/UpdatePage'));
const CanteenManagementPage = lazy(() => import('./pages/admin/CanteenManagementPage'));
const CanteenDashboardPage = lazy(() => import('./pages/canteen/CanteenDashboardPage'));
const CheckInPage = lazy(() => import('./pages/canteen/CheckInPage'));
const VendorDashboardPage = lazy(() => import('./pages/vendor/VendorDashboardPage'));
const VendorPickupStatsPage = lazy(() => import('./pages/vendor/VendorPickupStatsPage'));
const VendorManagementPage = lazy(() => import('./pages/admin/VendorManagementPage'));
const WeeklyMenuPage = lazy(() => import('./pages/admin/WeeklyMenuPage'));
const BrandingSettingsPage = lazy(() => import('./pages/admin/BrandingSettingsPage'));
const SecurityPage = lazy(() => import('./pages/admin/SecurityPage'));

// Layout
import Layout from './components/Layout/Layout';
import ForcePasswordChange from './components/ForcePasswordChange';
import AnnouncementPopup from './components/AnnouncementPopup';

// Protected Route Component
const ProtectedRoute = ({ children, roles }: { children: React.ReactNode; roles?: string[] }) => {
    const { user, isLoading, refreshUser } = useAuth();

    if (isLoading) {
        return (
            <div className="min-h-screen flex items-center justify-center">
                <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-cyan-500"></div>
            </div>
        );
    }

    if (!user) {
        return <Navigate to="/login" replace />;
    }

    // Force password change for first-login users
    if (user.mustChangePassword) {
        return <ForcePasswordChange onPasswordChanged={refreshUser} />;
    }

    if (roles && !roles.includes(user.role)) {
        // If vendor tries to access user/admin pages, redirect to vendor dashboard
        if (user.role === 'VENDOR') {
            return <Navigate to="/vendor" replace />;
        }
        return <Navigate to="/" replace />;
    }

    return <>{children}</>;
};

function AppRoutes() {
    return (
        <Routes>
            <Route path="/login" element={<LoginPage />} />

            {/* Kiosk mode: public route, isolated from Layout/nav (grilling 2026-09-11).
                Pre-login menu display is public; ordering happens after in-kiosk login. */}
            <Route path="/kiosk" element={<KioskPage />} />

            {/* Persistent Layout for all authenticated routes */}
            <Route element={
                <Layout>
                    <Outlet />
                </Layout>
            }>
                <Route element={<ProtectedRoute roles={['USER', 'ADMIN', 'CANTEEN']}><Outlet /></ProtectedRoute>}>
                    <Route path="/" element={<OrderPage />} />
                    <Route path="/menu" element={<FoodMenuPage />} />
                    <Route path="/history" element={<HistoryPage />} />
                </Route>

                {/* Shared Routes (Including VENDOR) */}
                <Route element={<ProtectedRoute roles={['USER', 'ADMIN', 'CANTEEN', 'VENDOR']}><Outlet /></ProtectedRoute>}>
                    <Route path="/settings" element={<SettingsPage />} />
                    <Route path="/about" element={<AboutPage />} />
                    <Route path="/terms" element={<TermsPage />} />
                </Route>

                {/* Admin Routes */}
                <Route element={<ProtectedRoute roles={['ADMIN']}><Suspense fallback={<div className="flex items-center justify-center h-screen"><div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-orange-500"></div></div>}><Outlet /></Suspense></ProtectedRoute>}>
                    <Route path="/admin/dashboard" element={<DashboardPage />} />
                    <Route path="/admin/orders" element={<OrderListPage />} />
                    <Route path="/admin/shifts" element={<ShiftConfigPage />} />
                    <Route path="/admin/users" element={<UserManagementPage />} />
                    <Route path="/admin/companies" element={<CompanyManagementPage />} />
                    <Route path="/admin/canteens" element={<CanteenManagementPage />} />
                    <Route path="/admin/blacklist" element={<BlacklistPage />} />
                    <Route path="/admin/export" element={<ExportPage />} />
                    <Route path="/admin/costs" element={<CostAnalysisPage />} />
                    <Route path="/admin/announcements" element={<AnnouncementPage />} />
                    <Route path="/admin/agreement" element={<UserAgreementPage />} />
                    <Route path="/admin/calendar" element={<CalendarPage />} />
                    <Route path="/admin/time-settings" element={<TimeSettingsPage />} />
                    <Route path="/admin/audit-log" element={<AuditLogPage />} />
                    <Route path="/admin/messages" element={<MessagesPage />} />
                    <Route path="/admin/email-settings" element={<EmailSettingsPage />} />
                    <Route path="/admin/performance" element={<PerformancePage />} />
                    <Route path="/admin/backup" element={<BackupRestorePage />} />
                    <Route path="/admin/uptime" element={<UptimeHistoryPage />} />
                    <Route path="/admin/update" element={<UpdatePage />} />
                    <Route path="/admin/vendors" element={<VendorManagementPage />} />
                    <Route path="/admin/weekly-menu" element={<WeeklyMenuPage />} />
                    <Route path="/admin/branding" element={<BrandingSettingsPage />} />
                    <Route path="/admin/security" element={<SecurityPage />} />
                </Route>

                {/* Canteen Routes */}
                <Route element={<ProtectedRoute roles={['CANTEEN', 'ADMIN']}><Suspense fallback={<div className="flex items-center justify-center h-screen"><div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-[#f59e0b]"></div></div>}><Outlet /></Suspense></ProtectedRoute>}>
                    <Route path="/canteen" element={<CanteenDashboardPage />} />
                    <Route path="/canteen/checkin" element={<CheckInPage />} />
                </Route>

                {/* Vendor Routes */}
                <Route element={<ProtectedRoute roles={['VENDOR', 'ADMIN']}><Suspense fallback={<div className="flex items-center justify-center h-screen"><div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-teal-500"></div></div>}><Outlet /></Suspense></ProtectedRoute>}>
                    <Route path="/vendor" element={<VendorDashboardPage />} />
                    <Route path="/vendor/pickup-stats" element={<VendorPickupStatsPage />} />
                </Route>
            </Route>

            {/* Fallback */}
            <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
    );
}

/**
 * FE-NOTIF-NAV: Listens for the `hallofood:navigate` CustomEvent that the
 * notification consumers (bell, SSE toasts, native local-tap, FCM-tap)
 * dispatch, and routes through the React Router. Also replays a cold-start
 * FCM tap: native handlers stash the route in sessionStorage.pendingNav
 * before React mounts, and we drain it on the first render.
 */
function GlobalNavListener() {
    const navigate = useNavigate();
    useEffect(() => {
        const handler = (e: Event) => {
            const route = (e as CustomEvent<string>).detail;
            if (typeof route === 'string' && route.startsWith('/')) {
                try { sessionStorage.removeItem('pendingNav'); } catch { /* noop */ }
                navigate(route);
            }
        };
        window.addEventListener('hallofood:navigate', handler);

        const swHandler = (e: MessageEvent) => {
            if (e.data?.type === 'hallofood:navigate' && typeof e.data.url === 'string' && e.data.url.startsWith('/')) {
                navigate(e.data.url);
            }
        };
        if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
            navigator.serviceWorker.addEventListener('message', swHandler);
        }

        // Cold-start replay: if a native handler ran before this component
        // mounted, it stashed the route here. Consume and clear so a reload
        // doesn't re-fire the same navigation.
        try {
            const pending = sessionStorage.getItem('pendingNav');
            if (pending) {
                sessionStorage.removeItem('pendingNav');
                if (pending.startsWith('/')) navigate(pending);
            }
        } catch {
            // sessionStorage unavailable — ignore.
        }

        return () => {
            window.removeEventListener('hallofood:navigate', handler);
            if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
                navigator.serviceWorker.removeEventListener('message', swHandler);
            }
        };
    }, [navigate]);
    return null;
}

/**
 * Limits the number of visible toasts on the screen to prevent clutter.
 */
function ToastLimit() {
    const { toasts } = useToasterStore();
    
    useEffect(() => {
        toasts
            .filter((t) => t.visible)
            .filter((_, i) => i >= 3) // Keep only 3 most recent
            .forEach((t) => toast.dismiss(t.id));
    }, [toasts]);
    
    return null;
}

export default function App() {
    return (
        <MotionConfig reducedMotion="user">
            <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
                <AuthProvider>
                    <SSEProvider>
                        <GlobalNavListener />
                        <AppRoutes />
                        <ToastLimit />
                        <AppToaster />
                        <AnnouncementPopup />
                        <UpdatePrompt />
                    </SSEProvider>
                </AuthProvider>
            </BrowserRouter>
        </MotionConfig>
    );
}
