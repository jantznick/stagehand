import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useAuthStore } from '../stores/useAuthStore';
import AuthForm from '../components/AuthForm';

const LoginPage = () => {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const { login, forgotPassword, requestMagicLink } = useAuthStore();
    
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState(searchParams.get('error') === 'oidc_failed' ? 'That sign-in did not work for this organization.' : null);
    const [loading, setLoading] = useState(false);
    const [isResetMode, setIsResetMode] = useState(false);
    const [message, setMessage] = useState('');

    const [oidcConfig, setOidcConfig] = useState(null);
    const [options, setOptions] = useState({ signupEnabled: false, emailEnabled: false });

    const inviteToken = searchParams.get('invite_token');

    useEffect(() => {
        if (inviteToken) {
            navigate(`/register?invite_token=${inviteToken}`);
        }
    }, [inviteToken, navigate]);

    useEffect(() => {
        const load = async (address, apply) => {
            try {
                const response = await fetch(address);
                if (response.ok) apply(await response.json());
            } catch (err) {
                console.error(`Could not load ${address}:`, err);
            }
        };
        load('/api/v1/auth/options', setOptions);
        load('/api/v1/auth/check-oidc', (data) => setOidcConfig(data.ssoEnabled ? data : null));
    }, []);

    const handleLogin = async () => {
        setLoading(true);
        setError(null);
        try {
            await login(email, password);
            navigate('/dashboard');
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleForgotPassword = async () => {
        setLoading(true);
        setError(null);
        setMessage('');
        try {
            const result = await forgotPassword(email);
            setMessage(result.message);
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleMagicLink = async () => {
        if (!email) {
            setError("Please enter your email address first.");
            return;
        }
        setLoading(true);
        setError(null);
        setMessage('');
        try {
            const result = await requestMagicLink(email);
            setMessage(result.message);
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const toggleResetMode = (e) => {
        if (e) e.preventDefault();
        setIsResetMode(!isResetMode);
        setError(null);
        setMessage('');
        setPassword('');
    };
    
    const footerContent = isResetMode ? (
        <p>
            Remember your password?{' '}
            <a href="#" onClick={toggleResetMode} className="font-medium text-[var(--orange-wheel)] hover:text-opacity-80">
                Back to Sign In
            </a>
        </p>
    ) : (
        <div className="flex justify-between items-center w-full">
            {options.emailEnabled && <a href="#" onClick={toggleResetMode} className="font-medium text-[var(--orange-wheel)] hover:text-opacity-80 text-sm">
                Forgot password?
            </a>}
            {options.signupEnabled && <p className="text-sm">
                Don't have an account?{' '}
                <Link to="/register" className="font-medium text-[var(--orange-wheel)] hover:text-opacity-80">
                    Sign up
                </Link>
            </p>}
        </div>
    );

    return (
        <AuthForm
            formType={isResetMode ? 'forgot-password' : 'login'}
            title={isResetMode ? 'Reset your password' : 'Sign in to your account'}
            buttonText={isResetMode ? 'Send Reset Link' : 'Login'}
            onSubmit={isResetMode ? handleForgotPassword : handleLogin}
            error={error}
            loading={loading}
            email={email}
            setEmail={setEmail}
            password={isResetMode ? undefined : password}
            setPassword={isResetMode ? undefined : setPassword}
            domainCheckMessage={isResetMode ? (message || 'Enter your email to receive a password reset link.') : null}
            message={message}
            footerContent={footerContent}
            onMagicLinkClick={options.emailEnabled ? handleMagicLink : undefined}
            ssoText={!isResetMode && oidcConfig ? oidcConfig.buttonText : undefined}
            onSsoClick={() => { window.location.href = '/api/v1/auth/oidc'; }}
        />
    );
};

export default LoginPage; 