import React, { useEffect, useState } from 'react';
import { Toaster } from 'react-hot-toast';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import useAuthStore from './stores/useAuthStore';
import useHierarchyStore from './stores/useHierarchyStore';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import ResetPasswordPage from './pages/ResetPasswordPage';
import DashboardPage from './pages/DashboardPage';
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

    useEffect(() => {
        checkAuth().finally(() => setReady(true));
    }, [checkAuth]);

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
        <div className="flex h-screen bg-[var(--prussian-blue)] text-white">
            {user && user.emailVerified && <Sidebar />}
            <main className="flex-1 flex flex-col overflow-y-auto">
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