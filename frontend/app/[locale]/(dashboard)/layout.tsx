'use client';
import {Sidebar} from '@/components/ui/Sidebar';
import {useAuth} from '@/context/AuthContext';
import {redirect} from '@/navigation';
import {Spinner} from '@/components/ui/Spinner';
import {Button} from '@/components/ui/Button';
import {useLocale, useTranslations} from 'next-intl';
import {SalesTabsProvider} from '@/context/SalesTabsContext';

export default function DashboardLayout({children}: {children: React.ReactNode}) {
    const locale = useLocale();
    const t = useTranslations('common');
    const {user, loading, sessionUnverified, retrySession} = useAuth();

    if (loading) {
        return (
            <div className="flex h-screen items-center justify-center">
                <div className="glass-strong rounded-2xl px-8 py-6 flex flex-col items-center gap-3">
                    <Spinner size="lg" />
                    <p className="text-sm text-[var(--color-muted-foreground)]">{t('loading')}</p>
                </div>
            </div>
        );
    }
    if (!user && sessionUnverified) {
        return (
            <div className="flex h-screen items-center justify-center p-4">
                <div className="glass-strong rounded-2xl px-8 py-6 flex flex-col items-center gap-3" role="alert">
                    <p className="text-sm text-[var(--color-foreground)]">{t('serverUnreachable')}</p>
                    <Button onClick={retrySession}>{t('retry')}</Button>
                </div>
            </div>
        );
    }
    if (!user) redirect({href: '/login', locale});

    return (
        <SalesTabsProvider>
            <div className="flex h-screen">
                <Sidebar />
                <main className="flex-1 overflow-auto p-3 pt-14 sm:p-4 md:p-6 md:pt-6">
                    <div className="mx-auto max-w-7xl">{children}</div>
                </main>
            </div>
        </SalesTabsProvider>
    );
}
