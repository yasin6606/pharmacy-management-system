// context/SalesTabsContext.tsx
'use client';
import {createContext, useContext, useEffect, useState, ReactNode, useCallback} from 'react';
import {DrugBatch} from '@/types';
import {useAuth} from '@/context/AuthContext';
import {SALES_TABS_STORAGE_KEY} from '@/lib/salesTabsStorage';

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
export type PosStatus = 'idle' | 'pending' | 'approved' | 'failed';

export interface TabPayment {
    method: PaymentMethod;
    customerName: string;
    customerFamily: string;
    customerPhone: string;
    insuranceProvider: InsuranceProvider;
    insuranceMemberId: string;
    posStatus: PosStatus;
    posReference: string;
    /** Amount sent to the terminal; the sale may only complete for exactly this amount. */
    posAmount: number;
    posError: '' | 'start' | 'declined' | 'confirm';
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
    posAmount: 0,
    posError: '',
    busy: false,
};

const EMPTY_BASKET: BasketItem[] = [];

/** A charge is open on (or already taken by) the card terminal. */
export function isPosLocked(payment: TabPayment) {
    return payment.posStatus === 'pending' || payment.posStatus === 'approved';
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
        const raw = sessionStorage.getItem(SALES_TABS_STORAGE_KEY);
        const saved = raw ? JSON.parse(raw) : null;
        if (saved?.userId !== userId) return EMPTY_STATE;
        const state = saved.state as SalesTabsState;
        const payments: Record<number, TabPayment> = {};
        for (const [id, payment] of Object.entries(state.payments)) {
            payments[Number(id)] = {...payment, busy: false};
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
    const [state, setState] = useState<SalesTabsState>(() => loadState(userId));

    useEffect(() => {
        // No token means logged out or expired: the stored tabs were just cleared, keep it that way
        if (!userId || !sessionStorage.getItem('token')) return;
        try {
            sessionStorage.setItem(SALES_TABS_STORAGE_KEY, JSON.stringify({userId, state}));
        } catch {
            // Storage full or blocked: tabs still work in memory
        }
    }, [state, userId]);

    const addTab = useCallback(() => {
        setState((prev) => {
            const id = prev.lastId + 1;
            return {...prev, lastId: id, activeTabId: id, tabs: [...prev.tabs, {id}]};
        });
    }, []);

    const removeTab = useCallback((id: number) => {
        setState((prev) => {
            const tabs = prev.tabs.filter((t) => t.id !== id);
            const {[id]: _basket, ...baskets} = prev.baskets;
            const {[id]: _payment, ...payments} = prev.payments;
            const activeTabId = prev.activeTabId === id ? (tabs[0]?.id ?? null) : prev.activeTabId;
            return {...prev, tabs, baskets, payments, activeTabId};
        });
    }, []);

    const setActiveTabId = useCallback((id: number | null) => {
        setState((prev) => ({...prev, activeTabId: id}));
    }, []);

    const updateBasket = useCallback(
        (tabId: number, update: (items: BasketItem[]) => BasketItem[]) => {
            setState((prev) => {
                if (!prev.tabs.some((t) => t.id === tabId)) return prev;
                const basket = update(prev.baskets[tabId] ?? EMPTY_BASKET);
                return {...prev, baskets: {...prev.baskets, [tabId]: basket}};
            });
        },
        []
    );

    const updatePayment = useCallback((tabId: number, patch: Partial<TabPayment>) => {
        setState((prev) => {
            // The tab may have been closed while a request was in flight
            if (!prev.tabs.some((t) => t.id === tabId)) return prev;
            const payment = {...(prev.payments[tabId] ?? EMPTY_PAYMENT), ...patch};
            return {...prev, payments: {...prev.payments, [tabId]: payment}};
        });
    }, []);

    return (
        <SalesTabsContext.Provider
            value={{
                tabs: state.tabs,
                activeTabId: state.activeTabId,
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
