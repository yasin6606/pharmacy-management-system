'use client';
import {useCallback} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {apiGet, apiPost, apiPut, apiPatch, apiDelete, ApiError} from '@/lib/api';
import {useError} from '@/context/ErrorContext';
import {clientLog} from '@/lib/logger';

type Translate = (key: string, values?: Record<string, string>) => string;

function userFacingMessage(error: ApiError, t: Translate, locale: string): string {
    if (error.code === 'TIMEOUT') return t('timeout');
    if (error.status === 0) return t('network');
    if (error.status === 403) return t('forbidden');
    if (error.status === 429) return t('tooManyRequests');
    if (error.status >= 500) return t('server');
    // The server explains refusals in English only; give other languages a readable lead-in
    return locale === 'en' ? error.message : t('refused', {reason: error.message});
}

export function useApi() {
    const {addError} = useError();
    const t = useTranslations('errors');
    const locale = useLocale();

    const handleError = useCallback(
        (error: unknown) => {
            if (error instanceof ApiError) {
                // Avoid noisy toasts for auth bootstrap / silent redirects
                if (error.status === 401) {
                    clientLog.debug('Unauthorized (handled by interceptor)', {
                        code: error.code,
                        requestId: error.requestId,
                    });
                    return;
                }

                clientLog.warn('API call failed', {
                    status: error.status,
                    code: error.code,
                    requestId: error.requestId,
                    message: error.message,
                });

                addError({
                    message: userFacingMessage(error, t as Translate, locale),
                    status: error.status,
                    code: error.code,
                    requestId: error.requestId,
                    severity: error.status >= 500 ? 'error' : 'warning',
                });
                return;
            }

            clientLog.error('Unexpected client error', {
                message: error instanceof Error ? error.message : String(error),
            });
            addError({
                message: t('unexpected'),
                severity: 'error',
            });
        },
        [addError, t, locale]
    );

    const get = useCallback(
        async <T>(url: string, config?: Parameters<typeof apiGet>[1]): Promise<T | undefined> => {
            try {
                return await apiGet<T>(url, config);
            } catch (error) {
                handleError(error);
                return undefined;
            }
        },
        [handleError]
    );

    const post = useCallback(
        async <T>(
            url: string,
            data?: unknown,
            config?: Parameters<typeof apiPost>[2]
        ): Promise<T | undefined> => {
            try {
                return await apiPost<T>(url, data, config);
            } catch (error) {
                handleError(error);
                return undefined;
            }
        },
        [handleError]
    );

    const put = useCallback(
        async <T>(
            url: string,
            data?: unknown,
            config?: Parameters<typeof apiPut>[2]
        ): Promise<T | undefined> => {
            try {
                return await apiPut<T>(url, data, config);
            } catch (error) {
                handleError(error);
                return undefined;
            }
        },
        [handleError]
    );

    const patch = useCallback(
        async <T>(
            url: string,
            data?: unknown,
            config?: Parameters<typeof apiPatch>[2]
        ): Promise<T | undefined> => {
            try {
                return await apiPatch<T>(url, data, config);
            } catch (error) {
                handleError(error);
                return undefined;
            }
        },
        [handleError]
    );

    const del = useCallback(
        async <T>(url: string, config?: Parameters<typeof apiDelete>[1]): Promise<T | undefined> => {
            try {
                return await apiDelete<T>(url, config);
            } catch (error) {
                handleError(error);
                return undefined;
            }
        },
        [handleError]
    );

    return {get, post, put, patch, del, handleError};
}
