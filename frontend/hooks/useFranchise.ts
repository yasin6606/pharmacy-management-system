'use client';
import {useCallback, useEffect, useState} from 'react';
import {useAuth} from '@/context/AuthContext';
import {useApi} from '@/hooks/useAPI';

type FranchiseResponse = {
    franchiseAmount: number;
    insuranceCoveragePercent: number;
    hasFranchise: boolean;
};

/** Pricing rules the server applies to a sale, read fresh rather than from the login-time user. */
export function useFranchise() {
    const {get} = useApi();
    const {user} = useAuth();
    const [settings, setSettings] = useState<FranchiseResponse | null>(null);
    const [failed, setFailed] = useState(false);

    const reload = useCallback(async () => {
        setFailed(false);
        const data = await get<FranchiseResponse>('/settings/franchise');
        if (data) setSettings(data);
        else setFailed(true);
    }, [get]);

    useEffect(() => {
        reload();
    }, [reload]);

    const applies = settings?.hasFranchise ?? user?.currentBranch?.hasFranchise ?? false;

    return {
        /** False until the rules are known; totals must not be charged before that. */
        ready: settings !== null,
        failed,
        reload,
        franchiseFee: applies ? Math.round(Number(settings?.franchiseAmount ?? 0)) : 0,
        coveragePercent: Number(settings?.insuranceCoveragePercent ?? 70),
    };
}
