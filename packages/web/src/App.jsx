import React, { useEffect, useState } from 'react';
import { Toaster } from 'react-hot-toast';
import { Menu } from 'lucide-react';
import { PRODUCT_NAME } from 'product';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import useAuthStore from './stores/useAuthStore';
import useHierarchyStore from './stores/useHierarchyStore';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import ResetPasswordPage from './pages/ResetPasswordPage';
import DashboardPage from './pages/DashboardPage';
import FindingsPage from './pages/FindingsPage';
import IssuePage from './pages/IssuePage';
import SettingsPage from './pages/SettingsPage';
import Sidebar from './components/sidebar/Sidebar';
import VerifyEmailPage from './pages/VerifyEmailPage';
import MagicLinkVerifyPage from './pages/MagicLinkVerifyPage';

const PrivateRoute = ({ children }) => {
    const { user } = useAuthStore();
    if (!user) {
        return <Navigate to="/login" />;
    }
    // If user is logged in but not verified, redirect them to the verification page.
    if (!user.emailVerified) {
        return <Navigate to="/verify" />;
    }
    return children;
};

const AppContent = () => {
    const { user, checkAuth } = useAuthStore();
    const { fetchHierarchy, hierarchy, setInitialActiveItems, activeOrganization, setActiveItemsFromUrl } = useHierarchyStore();
    const location = useLocation();

    const [ready, setReady] = useState(false);
    const [isMenuOpen, setIsMenuOpen] = useState(false); // only matters on a phone, where the sidebar slides in

    useEffect(() => {
        checkAuth().finally(() => setReady(true));
    }, [checkAuth]);

    useEffect(() => setIsMenuOpen(false), [location.pathname]);

  useEffect(() => {
        if (user && hierarchy.length === 0) {
          fetchHierarchy();
        }
    }, [user, fetchHierarchy, hierarchy.length]);
  
    useEffect(() => {
        // When hierarchy data arrives and there's no active org, set the initial state.
        if (user && hierarchy.length > 0 && !activeOrganization) {
            if (location.pathname.startsWith('/teams/') || location.pathname.startsWith('/projects/') || location.pathname.startsWith('/company/')) {
                setActiveItemsFromUrl(location.pathname);
            } else {
                setInitialActiveItems();
            }
        }
    }, [user, hierarchy, activeOrganization, location.pathname, setInitialActiveItems, setActiveItemsFromUrl]);

    // Until the session is known, a reload would send signed-in people away from the page they are on
    if (!ready) return null;

    return (
        <div className="flex flex-col md:flex-row h-dvh bg-[var(--prussian-blue)] text-white">
            {user && user.emailVerified && (
                <>
                    <header className="md:hidden flex items-center gap-2 px-2 py-1 border-b border-white/10">
                        <button type="button" onClick={() => setIsMenuOpen(true)} aria-label="Menu" className="p-3 rounded-lg hover:bg-white/10"><Menu size={22} /></button>
                        <span className="font-extrabold text-[var(--xanthous)]">{PRODUCT_NAME}</span>
                    </header>
                    {isMenuOpen && <button type="button" aria-label="Close menu" onClick={() => setIsMenuOpen(false)} className="md:hidden fixed inset-0 z-30 bg-black/60" />}
                    <div className={`${isMenuOpen ? 'fixed inset-y-0 left-0 z-40' : 'hidden'} md:block md:static`}><Sidebar /></div>
                </>
            )}
            <main className="flex-1 min-h-0 min-w-0 flex flex-col overflow-y-auto">
                <Routes>
                    <Route path="/login" element={
                        !user ? <LoginPage /> : <Navigate to={!user.emailVerified ? "/verify" : "/dashboard"} />
                    } />
                    <Route path="/login/verify" element={<MagicLinkVerifyPage />} />
                    <Route path="/register" element={
                        !user ? <RegisterPage /> : <Navigate to={!user.emailVerified ? "/verify" : "/dashboard"} />
                    } />
                    <Route path="/reset-password" element={<ResetPasswordPage />} />
                    <Route path="/verify" element={<VerifyEmailPage />} />
                    <Route
                        path="/dashboard"
                        element={<PrivateRoute><DashboardPage /></PrivateRoute>}
                    />
                    <Route
                        path="/company/:companyId"
                        element={<PrivateRoute><DashboardPage /></PrivateRoute>}
                    />
                    <Route
                        path="/teams/:teamId"
                        element={<PrivateRoute><DashboardPage /></PrivateRoute>}
                    />
                    <Route
                        path="/projects/:projectId"
                        element={<PrivateRoute><DashboardPage /></PrivateRoute>}
                    />
                    <Route path="/findings" element={<PrivateRoute><FindingsPage /></PrivateRoute>} />
                    <Route path="/findings/:issueId" element={<PrivateRoute><IssuePage /></PrivateRoute>} />
                    <Route
                        path="/settings/:itemType/:id"
                        element={<PrivateRoute><SettingsPage /></PrivateRoute>}
                    />
                    <Route path="/*" element={
                        !user ? <Navigate to="/login" /> : <Navigate to={!user.emailVerified ? "/verify" : "/dashboard"} />
                    } />
                </Routes>
            </main>
            <Toaster
                position="bottom-right"
                toastOptions={{
                    className: '',
                    style: {
                        margin: '10px',
                        background: '#333',
                        color: '#fff',
                        zIndex: 1000,
                    },
                }}
            />
        </div>
    );
};

const App = () => {
    return (
        <Router>
            <AppContent />
        </Router>
    );
}

export default App; 