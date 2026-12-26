'use client';

import {useForm} from 'react-hook-form';
import {zodResolver} from '@hookform/resolvers/zod';
import {z} from 'zod';
import {useTranslations} from 'next-intl';
import {Input} from '@/components/ui/Input';
import {Button} from '@/components/ui/Button';
import {apiPost, ApiError} from '@/lib/api';
import {isValidPassword} from '@/lib/passwordPolicy';
import {useRouter} from '@/navigation';
import {useState} from 'react';
import {Pill} from 'lucide-react';
import {ThemeToggle} from '@/components/ui/ThemeToggle';
import {LanguageSwitcher} from '@/components/ui/LanguageSwitcher';

export default function SetupPage() {
    const t = useTranslations('auth');
    const commonT = useTranslations('common');
    const msgT = useTranslations('messages');
    const employeesT = useTranslations('employees');

    const schema = z.object({
        email: z.string().email(employeesT('invalidEmail')),
        password: z.string().refine(isValidPassword, employeesT('passwordMinLength')),
        fullName: z.string().trim().min(1, employeesT('fullNameRequired')),
    });
    type FormData = z.infer<typeof schema>;

    const router = useRouter();
    const [error, setError] = useState('');

    const {
        register,
        handleSubmit,
        formState: {errors, isSubmitting},
    } = useForm<FormData>({
        resolver: zodResolver(schema),
    });

    const onSubmit = async (data: FormData) => {
        try {
            await apiPost<unknown>('/setup', data);
            router.push('/login');
        } catch (err: unknown) {
            if (err instanceof ApiError) {
                setError(err.message || msgT('error'));
            } else {
                setError(msgT('error'));
            }
        }
    };

    return (
        <div className="min-h-screen flex items-center justify-center px-4 py-10 relative">
            <div className="absolute top-4 end-4 flex items-center gap-2 z-10">
                <LanguageSwitcher />
                <ThemeToggle />
            </div>

            <div className="w-full max-w-md glass-strong rounded-2xl p-6 sm:p-8">
                <div className="flex flex-col items-center text-center mb-6">
                    <span className="glass-chip text-[var(--color-accent)] mb-3">
                        <Pill className="h-6 w-6" aria-hidden />
                    </span>
                    <h1 className="page-title text-2xl sm:text-3xl text-[var(--color-foreground)]">{t('setup')}</h1>
                    <p className="text-sm text-[var(--color-muted-foreground)] mt-1">{t('setupDescription')}</p>
                    <div className="glass-divider w-20 mt-4" aria-hidden />
                </div>

                {error && (
                    <div
                        className="bg-red-500/10 border border-red-500/25 text-[var(--color-destructive)] p-3 rounded-xl mb-4 text-sm"
                        role="alert"
                    >
                        {error}
                    </div>
                )}

                <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                    <Input label={t('fullName')} {...register('fullName')} error={errors.fullName?.message} />
                    <Input
                        label={t('email')}
                        type="email"
                        autoComplete="email"
                        {...register('email')}
                        error={errors.email?.message}
                    />
                    <Input
                        label={t('password')}
                        type="password"
                        autoComplete="new-password"
                        {...register('password')}
                        error={errors.password?.message}
                    />
                    <Button type="submit" className="w-full" disabled={isSubmitting}>
                        {isSubmitting ? commonT('loading') : t('createManager')}
                    </Button>
                </form>
            </div>
        </div>
    );
}
