// context/SalesTabsContext.tsx
'use client';
import {createContext, useContext, useEffect, useRef, useState, ReactNode, useCallback} from 'react';
import {DrugBatch} from '@/types';
import {useAuth} from '@/context/AuthContext';
import {salesTabsStorageKey} from '@/lib/salesTabsStorage';

export interface PatientTab {
    id: number;
}

export interface BasketItem {
    batch: DrugBatch;
    quantity: number;
    prescriptionRef?: string;
}

export type PaymentMethod = 'cash' | 'transfer' | 'pos' | 'credit';
export type InsuranceProvider = 'none' | 'tamin' | 'salamat' | 'mosalah' | 'other';
export type PosStatus = 'idle' | 'starting' | 'pending' | 'approved' | 'failed';

/** The exact sale request last sent for a tab, so a retry can never become a second sale. */
export interface SaleAttempt {
    requestId: string;
    /** Earlier attempts this one replaces; the server refuses the sale if one was saved after all. */
    replaces?: string[];
    body: {items: unknown[]; payment: Record<string, unknown>; expectedPatientShare: number};
    /** No definite answer yet: the server may or may not have saved it. */
    unresolved: boolean;
}

export interface TabPayment {
    method: PaymentMethod;
    customerName: string;
    customerFamily: string;
    customerPhone: string;
    insuranceProvider: InsuranceProvider;
    insuranceMemberId: string;
    posStatus: PosStatus;
    posReference: string;
    /** Chosen and stored before a charge is started, to find it again if the reply is lost. */
    posRequestId: string;
    /** Amount sent to the terminal; the sale may only complete for exactly this amount. */
    posAmount: number;
    posError: '' | 'start' | 'startCheck' | 'startUnknown' | 'declined' | 'confirm' | 'expired';
    saleError: '' | 'total' | 'posUsed' | 'recorded';
    saleAttempt: SaleAttempt | null;
    /** A request for this tab is in flight. Never persisted. */
    busy: boolean;
}

const EMPTY_PAYMENT: TabPayment = {
    method: 'cash',
    customerName: '',
    customerFamily: '',
    customerPhone: '',
    insuranceProvider: 'none',
    insuranceMemberId: '',
    posStatus: 'idle',
    posReference: '',
    posRequestId: '',
    posAmount: 0,
    posError: '',
    saleError: '',
    saleAttempt: null,
    busy: false,
};

const EMPTY_BASKET: BasketItem[] = [];

/** A charge is open on (or already taken by) the card terminal, or may be. */
export function isPosLocked(payment: TabPayment) {
    return ['starting', 'pending', 'approved'].includes(payment.posStatus);
}

/** Closing the tab could lose a card charge, or a sale whose outcome is unknown. */
export function mustKeepTab(payment: TabPayment) {
    return isPosLocked(payment) || payment.busy || Boolean(payment.saleAttempt?.unresolved);
}

interface SalesTabsState {
    tabs: PatientTab[];
    activeTabId: number | null;
    baskets: Record<number, BasketItem[]>;
    payments: Record<number, TabPayment>;
    lastId: number;
}

interface SalesTabsContextType {
    tabs: PatientTab[];
    activeTabId: number | null;
    /** Some tab holds a card charge or a sale that may not have been saved */
    hasUnfinishedPayment: boolean;
    addTab: () => void;
    removeTab: (id: number) => void;
    setActiveTabId: (id: number | null) => void;
    getBasket: (tabId: number) => BasketItem[];
    updateBasket: (tabId: number, update: (items: BasketItem[]) => BasketItem[]) => void;
    getPayment: (tabId: number) => TabPayment;
    updatePayment: (tabId: number, patch: Partial<TabPayment>) => void;
}

const SalesTabsContext = createContext<SalesTabsContextType | undefined>(undefined);

const EMPTY_STATE: SalesTabsState = {tabs: [], activeTabId: null, baskets: {}, payments: {}, lastId: 0};

function loadState(userId: string | undefined): SalesTabsState {
    if (typeof window === 'undefined' || !userId) return EMPTY_STATE;
    try {
        const raw = sessionStorage.getItem(salesTabsStorageKey(userId));
        const saved = raw ? JSON.parse(raw) : null;
        if (!saved) return EMPTY_STATE;
        const state = saved as SalesTabsState;
        const payments: Record<number, TabPayment> = {};
        for (const [id, payment] of Object.entries(state.payments)) {
            payments[Number(id)] = {...EMPTY_PAYMENT, ...payment, busy: false};
        }
        return {...state, payments};
    } catch {
        return EMPTY_STATE;
    }
}

/** Must only mount once the user is known (see the dashboard layout). */
export function SalesTabsProvider({children}: {children: ReactNode}) {
    const {user} = useAuth();
    const userId = user?.id;
    const [state, setRendered] = useState<SalesTabsState>(() => loadState(userId));
    const latest = useRef(state);
    const mounted = useRef(true);

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);

    /** Saves before returning, so a sale request is on record before it is sent. */
    const setState = useCallback(
        (update: (prev: SalesTabsState) => SalesTabsState) => {
            // A late answer to a provider that was replaced must not overwrite the live one's tabs
            if (!mounted.current) return;
            const next = update(latest.current);
            if (next === latest.current) return;
            latest.current = next;
            setRendered(next);
            // No token means logged out or expired: leave what is stored (or cleared) as it is
            if (!userId || !sessionStorage.getItem('token')) return;
            try {
                sessionStorage.setItem(salesTabsStorageKey(userId), JSON.stringify(next));
            } catch {
                // Storage full or blocked: tabs still work in memory
            }
        },
        [userId]
    );

    const addTab = useCallback(() => {
        setState((prev) => {
            const id = prev.lastId + 1;
            return {...prev, lastId: id, activeTabId: id, tabs: [...prev.tabs, {id}]};
        });
    }, [setState]);

    const removeTab = useCallback((id: number) => {
        setState((prev) => {
            const tabs = prev.tabs.filter((t) => t.id !== id);
            const {[id]: _basket, ...baskets} = prev.baskets;
            const {[id]: _payment, ...payments} = prev.payments;
            const activeTabId = prev.activeTabId === id ? (tabs[0]?.id ?? null) : prev.activeTabId;
            return {...prev, tabs, baskets, payments, activeTabId};
        });
    }, [setState]);

    const setActiveTabId = useCallback((id: number | null) => {
        setState((prev) => ({...prev, activeTabId: id}));
    }, [setState]);

    const updateBasket = useCallback(
        (tabId: number, update: (items: BasketItem[]) => BasketItem[]) => {
            setState((prev) => {
                if (!prev.tabs.some((t) => t.id === tabId)) return prev;
                const basket = update(prev.baskets[tabId] ?? EMPTY_BASKET);
                return {...prev, baskets: {...prev.baskets, [tabId]: basket}};
            });
        },
        [setState]
    );

    const updatePayment = useCallback((tabId: number, patch: Partial<TabPayment>) => {
        setState((prev) => {
            // The tab may have been closed while a request was in flight
            if (!prev.tabs.some((t) => t.id === tabId)) return prev;
            const payment = {...(prev.payments[tabId] ?? EMPTY_PAYMENT), ...patch};
            return {...prev, payments: {...prev.payments, [tabId]: payment}};
        });
    }, [setState]);

    return (
        <SalesTabsContext.Provider
            value={{
                tabs: state.tabs,
                activeTabId: state.activeTabId,
                hasUnfinishedPayment: Object.values(state.payments).some(mustKeepTab),
                addTab,
                removeTab,
                setActiveTabId,
                getBasket: (tabId) => state.baskets[tabId] ?? EMPTY_BASKET,
                updateBasket,
                getPayment: (tabId) => state.payments[tabId] ?? EMPTY_PAYMENT,
                updatePayment,
            }}
        >
            {children}
        </SalesTabsContext.Provider>
    );
}

export function useSalesTabs() {
    const ctx = useContext(SalesTabsContext);
    if (!ctx) throw new Error('useSalesTabs must be used within SalesTabsProvider');
    return ctx;
}
