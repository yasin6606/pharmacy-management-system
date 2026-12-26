'use client';
import {createContext, useContext, useState, useEffect, useCallback, ReactNode} from 'react';
import {LoginResponse, User} from '@/types';
import {useRouter} from '@/navigation';
import {usePathname} from 'next/navigation';
import {apiGet, apiPost, ApiError} from '@/lib/api';
import {clearStoredSalesTabs} from '@/lib/salesTabsStorage';

interface AuthContextType {
    user: User | null;
    loading: boolean;
    /** A session exists but could not be checked (server down, network lost) */
    sessionUnverified: boolean;
    retrySession: () => Promise<void>;
    login: (email: string, password: string) => Promise<void>;
    logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function getLocaleFromPath(pathname: string): string {
    const segments = pathname.split('/').filter(Boolean);
    const first = segments[0];
    return first === 'fa' || first === 'en' ? first : 'en';
}

export function AuthProvider({children}: { children: ReactNode }) {
    const [user, setUser] = useState<User | null>(null);
    const [loading, setLoading] = useState(true);
    const [sessionUnverified, setSessionUnverified] = useState(false);
    const router = useRouter();
    const pathname = usePathname();

    const loadUser = useCallback(async () => {
        const dropSession = () => {
            setUser(null);
            sessionStorage.removeItem('token');
            clearStoredSalesTabs();
        };

        setSessionUnverified(false);
        if (!sessionStorage.getItem('token')) {
            setUser(null);
            setLoading(false);
            return;
        }
        setLoading(true);
        try {
            const userData = await apiGet<User>('/auth/me');
            if (userData?.id) setUser(userData);
            else dropSession();
        } catch (error) {
            // Only a definite "no" ends the session; an outage must not log people out
            if (error instanceof ApiError && [401, 403, 404].includes(error.status)) dropSession();
            else setSessionUnverified(true);
        } finally {
            setLoading(false);
        }
    }, []);

    // Get current user on mount
    useEffect(() => {
        loadUser();
    }, [loadUser]);

    // Redirect logic
    useEffect(() => {
        if (loading) return;
        const publicRoutes = ['/login', '/setup'];
        const isPublic = publicRoutes.some(
            (route) => pathname.endsWith(route) || pathname.includes(`/${route}`)
        );
        if (!user && !isPublic && !sessionUnverified) {
            router.replace('/login');
        } else if (user && isPublic) {
            router.replace('/dashboard');
        }
    }, [user, loading, sessionUnverified, pathname, router]);

    const login = async (email: string, password: string) => {
        const res = await apiPost<LoginResponse>('/auth/login', {email, password});

        if (res) {
            sessionStorage.setItem('token', res.token);
            setSessionUnverified(false);
            setUser(res.employee);
            router.push('/dashboard');
        }
    };

    const logout = async () => {
        try {
            await apiPost('/auth/logout');
        } catch {
            // silent
        }
        sessionStorage.removeItem('token');
        clearStoredSalesTabs();
        setUser(null);
        // Hard reload with correct locale to avoid hook mismatch
        const locale = getLocaleFromPath(pathname);
        window.location.replace(`/${locale}/login`);
    };

    return (
        <AuthContext.Provider value={{user, loading, sessionUnverified, retrySession: loadUser, login, logout}}>
            {children}
        </AuthContext.Provider>
    );
}

export const useAuth = () => {
    const ctx = useContext(AuthContext);
    if (!ctx) throw new Error('useAuth must be used within AuthProvider');
    return ctx;
};
