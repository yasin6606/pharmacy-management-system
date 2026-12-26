'use client';
import {useState, useEffect, useMemo} from 'react';
import {useTranslations, useLocale} from 'next-intl';
import {useApi} from '@/hooks/useAPI';
import {useAuth} from '@/context/AuthContext';
import {DrugBatch} from '@/types';
import {Input} from '@/components/ui/Input';
import {Button} from '@/components/ui/Button';
import {Spinner} from '@/components/ui/Spinner';
import {Search, Plus, Minus, X, CreditCard, CheckCircle2} from 'lucide-react';
import {useFranchise} from '@/hooks/useFranchise';
import {InsuranceProvider, PaymentMethod, isPosLocked, useSalesTabs} from '@/context/SalesTabsContext';
import {formatIRR} from '@/lib/currency';
import {ApiError, apiPost} from '@/lib/api';

interface PatientBasketProps {
    tabId: number;
    patientLabel: string;
    onRemoveTab: () => void;
}

export function PatientBasket({tabId, patientLabel, onRemoveTab}: PatientBasketProps) {
    const t = useTranslations('sales');
    const c = useTranslations('common');
    const locale = useLocale() as 'fa' | 'en';
    const {user} = useAuth();
    const {get, post, handleError} = useApi();
    const {getBasket, updateBasket, getPayment, updatePayment} = useSalesTabs();

    const basket = getBasket(tabId);
    const payment = getPayment(tabId);
    const {method, insuranceProvider, insuranceMemberId, posStatus, posReference, posAmount, busy} = payment;

    // The terminal was told a fixed amount, so nothing that changes the total may move under it.
    // A request in flight (starting a charge, saving the sale) needs the same protection.
    const locked = busy || isPosLocked(payment);

    const [batches, setBatches] = useState<DrugBatch[]>([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [confirmRelease, setConfirmRelease] = useState(false);

    const pricing = useFranchise();
    const {coveragePercent, franchiseFee} = pricing;

    useEffect(() => {
        if (!user?.currentBranchId) {
            setLoading(false);
            return;
        }
        get<DrugBatch[]>(`/inventory/branches/${user.currentBranchId}/inventory`)
            .then((data) => setBatches(data ? data.filter((b) => b.count > 0) : []))
            .finally(() => setLoading(false));
    }, [user?.currentBranchId, get]);

    // A basket restored after a refresh may hold old prices or stock; use the ones just loaded
    useEffect(() => {
        if (locked || batches.length === 0) return;
        const fresh = new Map(batches.map((b) => [b.id, b]));
        updateBasket(tabId, (items) => items.map((i) => ({...i, batch: fresh.get(i.batch.id) ?? i.batch})));
    }, [batches, locked, tabId, updateBasket]);

    const filteredBatches = useMemo(() => {
        if (!search.trim()) return batches;
        const q = search.toLowerCase();
        return batches.filter(
            (b) =>
                b.drug?.name?.toLowerCase().includes(q) ||
                b.drug?.company?.toLowerCase().includes(q)
        );
    }, [batches, search]);

    const addToBasket = (batch: DrugBatch) => {
        updateBasket(tabId, (items) => {
            const existing = items.find((i) => i.batch.id === batch.id);
            if (!existing) return [...items, {batch, quantity: 1}];
            if (existing.quantity + 1 > batch.count) return items;
            return items.map((i) => (i === existing ? {...i, quantity: i.quantity + 1} : i));
        });
    };

    const updateQuantity = (batchId: string, delta: number) => {
        updateBasket(tabId, (items) =>
            items.map((i) => {
                const quantity = i.quantity + delta;
                if (i.batch.id !== batchId || quantity < 1 || quantity > i.batch.count) return i;
                return {...i, quantity};
            })
        );
    };

    const removeItem = (batchId: string) => {
        updateBasket(tabId, (items) => items.filter((i) => i.batch.id !== batchId));
    };

    // Same rounding as the server: whole-rial unit price, then per-line coverage
    const lineTotal = (batch: DrugBatch, quantity: number) =>
        Math.round(Number(batch.sellingPrice ?? 0)) * quantity;

    const subtotal = basket.reduce((sum, i) => sum + lineTotal(i.batch, i.quantity), 0);
    const insuranceCoverage =
        insuranceProvider === 'none'
            ? 0
            : basket.reduce(
                  (sum, i) =>
                      i.batch.drug?.insuranceEligible
                          ? sum + Math.round((lineTotal(i.batch, i.quantity) * coveragePercent) / 100)
                          : sum,
                  0
              );
    const patientShare = subtotal - insuranceCoverage + franchiseFee;

    const selectMethod = (next: PaymentMethod) => {
        if (next === method) return;
        updatePayment(tabId, {method: next, posStatus: 'idle', posReference: '', posAmount: 0, posError: ''});
    };

    const initiatePos = async () => {
        if (busy || !pricing.ready || patientShare <= 0 || basket.length === 0) return;
        updatePayment(tabId, {busy: true, posError: ''});
        const data = await post<{referenceCode: string; amount: number}>('/integrations/pos/initiate', {
            amount: patientShare,
        });
        updatePayment(
            tabId,
            data?.referenceCode
                ? {
                      busy: false,
                      posStatus: 'pending',
                      posReference: data.referenceCode,
                      posAmount: Number(data.amount ?? patientShare),
                  }
                : {busy: false, posStatus: 'failed', posError: 'start'}
        );
    };

    const confirmPos = async () => {
        if (busy || !posReference) return;
        updatePayment(tabId, {busy: true, posError: ''});
        const data = await post<{success: boolean}>('/integrations/pos/confirm', {
            referenceCode: posReference,
            approved: true,
        });
        // The card may have been charged even when we could not record it, so anything but a
        // clear yes leaves the charge pending for the cashier to retry or cancel.
        updatePayment(
            tabId,
            data?.success === true
                ? {busy: false, posStatus: 'approved'}
                : {busy: false, posError: 'confirm'}
        );
    };

    /** Cancel a pending charge, or drop an approved one the cashier has refunded on the terminal. */
    const releasePos = async () => {
        if (busy || !posReference) return;
        updatePayment(tabId, {busy: true, posError: ''});
        let released = true;
        try {
            await apiPost('/integrations/pos/confirm', {referenceCode: posReference, approved: false});
        } catch (error) {
            // Not found means the server holds no such charge any more: nothing left to cancel
            if (!(error instanceof ApiError && error.status === 404)) {
                released = false;
                handleError(error);
            }
        }
        setConfirmRelease(false);
        updatePayment(
            tabId,
            released
                ? {busy: false, posStatus: 'failed', posReference: '', posAmount: 0, posError: 'declined'}
                : {busy: false, posError: 'confirm'}
        );
    };

    const canComplete =
        !busy &&
        pricing.ready &&
        basket.length > 0 &&
        !(insuranceProvider !== 'none' && !insuranceMemberId.trim()) &&
        !(method === 'pos' && (posStatus !== 'approved' || posAmount !== patientShare));

    const handleCompleteSale = async () => {
        if (!canComplete) return;

        updatePayment(tabId, {busy: true});
        const items = basket.map((i) => ({
            drugBatchId: i.batch.id,
            quantity: i.quantity,
            prescriptionRef: i.prescriptionRef,
        }));

        const paymentPayload: Record<string, unknown> = {
            method,
            insuranceProvider,
            insuranceMemberId: insuranceProvider !== 'none' ? insuranceMemberId.trim() : undefined,
        };
        if (method === 'credit') {
            paymentPayload.customerName = payment.customerName || undefined;
            paymentPayload.customerFamily = payment.customerFamily || undefined;
            paymentPayload.customerPhone = payment.customerPhone || undefined;
        }
        if (method === 'pos') {
            paymentPayload.posReference = posReference;
        }

        const result = await post('/sales/batch', {items, payment: paymentPayload});
        if (result) onRemoveTab();
        else updatePayment(tabId, {busy: false});
    };

    return (
        <div className="flex flex-col h-full">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 p-4 flex-1 min-h-0">
                <div className="flex flex-col min-h-0">
                    <div className="relative mb-3">
                        <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input
                            placeholder={t('searchPlaceholder')}
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            className="pl-8 text-xs sm:text-sm"
                        />
                    </div>

                    {loading ? (
                        <div className="flex justify-center py-12">
                            <Spinner />
                        </div>
                    ) : (
                        <div className="flex-1 overflow-y-auto space-y-1 pr-1">
                            {filteredBatches.map((batch) => (
                                <button
                                    key={batch.id}
                                    type="button"
                                    className="w-full text-left px-3 py-2 border border-[var(--color-border)] rounded-xl hover:bg-[var(--color-muted)] transition-colors disabled:opacity-60 disabled:cursor-not-allowed text-xs sm:text-sm flex justify-between items-start"
                                    disabled={locked}
                                    onClick={() => addToBasket(batch)}
                                >
                                    <div>
                                        <div className="font-medium">{batch.drug?.name}</div>
                                        <div className="text-muted-foreground">{batch.drug?.company}</div>
                                        {batch.drug?.insuranceEligible ? (
                                            <span className="text-[10px] text-emerald-600">{t('insuranceOk')}</span>
                                        ) : (
                                            <span className="text-[10px] text-muted-foreground">{t('cashOnly')}</span>
                                        )}
                                    </div>
                                    <div className="text-right ml-3">
                                        <div className="font-semibold tabular-nums">
                                            {formatIRR(batch.sellingPrice, locale)}
                                        </div>
                                        <div className="text-xs">{t('stockLabel')}: {batch.count}</div>
                                    </div>
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                <div className="border border-[var(--color-border)] rounded-xl p-3 flex flex-col min-h-0">
                    <h3 className="text-sm font-medium mb-2">
                        {t('basket')} ({basket.length}) · {patientLabel}
                    </h3>
                    <div className="flex-1 overflow-y-auto space-y-2 pr-1">
                        {basket.length === 0 ? (
                            <p className="text-xs text-muted-foreground text-center py-8">{t('emptyBasket')}</p>
                        ) : (
                            basket.map((item) => (
                                <div
                                    key={item.batch.id}
                                    className="flex items-center justify-between text-xs border-b border-border pb-1 last:border-0"
                                >
                                    <div className="flex-1 min-w-0">
                                        <div className="font-medium truncate">{item.batch.drug?.name}</div>
                                        <div className="text-muted-foreground tabular-nums">
                                            {formatIRR(item.batch.sellingPrice, locale)} × {item.quantity}
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-1 ml-2">
                                        <Button
                                            variant="ghost"
                                            size="icon"
                                            className="h-5 w-5"
                                            disabled={locked}
                                            onClick={() => updateQuantity(item.batch.id, -1)}
                                        >
                                            <Minus className="h-3 w-3" />
                                        </Button>
                                        <span className="w-4 text-center">{item.quantity}</span>
                                        <Button
                                            variant="ghost"
                                            size="icon"
                                            className="h-5 w-5"
                                            disabled={locked}
                                            onClick={() => updateQuantity(item.batch.id, 1)}
                                        >
                                            <Plus className="h-3 w-3" />
                                        </Button>
                                        <Button
                                            variant="ghost"
                                            size="icon"
                                            className="h-5 w-5 text-red-500"
                                            disabled={locked}
                                            onClick={() => removeItem(item.batch.id)}
                                        >
                                            <X className="h-3 w-3" />
                                        </Button>
                                    </div>
                                </div>
                            ))
                        )}
                    </div>
                </div>
            </div>

            <div className="border-t border-[var(--color-border)] p-4 space-y-3">
                <h3 className="text-sm font-medium">{t('paymentMethod')}</h3>
                <div className="flex flex-wrap gap-2">
                    {(['cash', 'transfer', 'pos', 'credit'] as PaymentMethod[]).map((option) => (
                        <Button
                            key={option}
                            variant={method === option ? 'default' : 'outline'}
                            size="sm"
                            disabled={locked}
                            onClick={() => selectMethod(option)}
                        >
                            {t(`payment.${option}`)}
                        </Button>
                    ))}
                </div>

                {method === 'credit' && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-2">
                        <Input
                            label={t('customerName')}
                            value={payment.customerName}
                            disabled={busy}
                            onChange={(e) => updatePayment(tabId, {customerName: e.target.value})}
                        />
                        <Input
                            label={t('customerFamily')}
                            value={payment.customerFamily}
                            disabled={busy}
                            onChange={(e) => updatePayment(tabId, {customerFamily: e.target.value})}
                        />
                        <Input
                            label={t('customerPhone')}
                            value={payment.customerPhone}
                            disabled={busy}
                            onChange={(e) => updatePayment(tabId, {customerPhone: e.target.value})}
                        />
                    </div>
                )}

                {method === 'pos' && (
                    <div className="rounded-xl border border-[var(--color-border)] p-3 space-y-2 bg-[var(--color-muted)]/30">
                        <div className="flex items-center gap-2 text-sm font-medium">
                            <CreditCard className="h-4 w-4" />
                            {t('posTerminal')}
                        </div>
                        <p className="text-xs text-muted-foreground">
                            {t('posChargePatientShare')}{' '}
                            <strong className="tabular-nums">
                                {formatIRR(isPosLocked(payment) ? posAmount : patientShare, locale)}
                            </strong>
                        </p>
                        {posStatus === 'idle' && (
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={busy || !pricing.ready || patientShare <= 0 || basket.length === 0}
                                onClick={initiatePos}
                            >
                                {busy ? c('loading') : t('initiatePos')}
                            </Button>
                        )}
                        {posStatus === 'pending' && (
                            <div className="space-y-2">
                                <p className="text-xs font-mono">{posReference}</p>
                                <p className="text-xs text-amber-600 dark:text-amber-400">{t('posWaiting')}</p>
                                {payment.posError === 'confirm' && (
                                    <p className="text-xs text-red-500" role="alert">
                                        {t('posConfirmFailed')}
                                    </p>
                                )}
                                <div className="flex flex-wrap gap-2">
                                    <Button type="button" size="sm" disabled={busy} onClick={confirmPos}>
                                        <CheckCircle2 className="h-4 w-4" />
                                        {t('posTerminalApproved')}
                                    </Button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={busy}
                                        onClick={releasePos}
                                    >
                                        {t('posCancelDecline')}
                                    </Button>
                                </div>
                            </div>
                        )}
                        {posStatus === 'approved' && (
                            <div className="space-y-2">
                                <p className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    {t('posApproved')} · {posReference}
                                </p>
                                {pricing.ready && posAmount !== patientShare && (
                                    <p className="text-xs text-red-500" role="alert">
                                        {t('posAmountMismatch')}
                                    </p>
                                )}
                                {confirmRelease ? (
                                    <>
                                        <p className="text-xs text-amber-600 dark:text-amber-400">
                                            {t('posRefundWarning')}
                                        </p>
                                        <div className="flex flex-wrap gap-2">
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="danger"
                                                disabled={busy}
                                                onClick={releasePos}
                                            >
                                                {t('posRefunded')}
                                            </Button>
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                disabled={busy}
                                                onClick={() => setConfirmRelease(false)}
                                            >
                                                {c('back')}
                                            </Button>
                                        </div>
                                    </>
                                ) : (
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={busy}
                                        onClick={() => setConfirmRelease(true)}
                                    >
                                        {t('posCancelApproved')}
                                    </Button>
                                )}
                            </div>
                        )}
                        {posStatus === 'failed' && (
                            <div className="space-y-2">
                                <p className="text-xs text-red-500">
                                    {payment.posError === 'start' ? t('posCouldNotStart') : t('posDeclined')}
                                </p>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={initiatePos}
                                    disabled={busy || !pricing.ready || patientShare <= 0 || basket.length === 0}
                                >
                                    {t('posRetry')}
                                </Button>
                            </div>
                        )}
                    </div>
                )}

                <div className="space-y-2">
                    <h3 className="text-sm font-medium">{t('patientInsurance')}</h3>
                    <div className="flex flex-wrap gap-2">
                        {(['none', 'tamin', 'salamat', 'mosalah', 'other'] as InsuranceProvider[]).map((id) => (
                            <Button
                                key={id}
                                variant={insuranceProvider === id ? 'default' : 'outline'}
                                size="sm"
                                disabled={locked}
                                onClick={() => updatePayment(tabId, {insuranceProvider: id})}
                            >
                                {t(`insuranceProviders.${id}`)}
                            </Button>
                        ))}
                    </div>
                    {insuranceProvider !== 'none' && (
                        <Input
                            label={t('insuranceMemberId')}
                            value={insuranceMemberId}
                            disabled={busy}
                            onChange={(e) => updatePayment(tabId, {insuranceMemberId: e.target.value})}
                            placeholder={t('insuranceMemberIdPlaceholder')}
                        />
                    )}
                </div>

                <div className="flex justify-between text-xs text-muted-foreground">
                    <span>{t('subtotal')}</span>
                    <span className="tabular-nums">{formatIRR(subtotal, locale)}</span>
                </div>
                {insuranceProvider !== 'none' && (
                    <div className="flex justify-between text-xs text-emerald-700 dark:text-emerald-400">
                        <span>{t('insuranceShare')} ({coveragePercent}%)</span>
                        <span className="tabular-nums">−{formatIRR(insuranceCoverage, locale)}</span>
                    </div>
                )}
                {franchiseFee > 0 && (
                    <div className="flex justify-between text-xs text-muted-foreground">
                        <span>{t('franchiseFee')}</span>
                        <span className="tabular-nums">{formatIRR(franchiseFee, locale)}</span>
                    </div>
                )}
                <div className="flex justify-between font-semibold text-sm">
                    <span>{t('patientPays')}</span>
                    <span className="tabular-nums">{formatIRR(patientShare, locale)}</span>
                </div>
                {pricing.failed && (
                    <div className="flex items-center justify-between gap-2 text-xs text-red-500" role="alert">
                        <span>{t('pricingUnavailable')}</span>
                        <Button type="button" size="sm" variant="outline" onClick={pricing.reload}>
                            {c('retry')}
                        </Button>
                    </div>
                )}
                <Button className="w-full mt-2" onClick={handleCompleteSale} disabled={!canComplete}>
                    {busy && posStatus !== 'pending' ? c('saving') : t('completeSale')}
                </Button>
                {method === 'pos' && posStatus !== 'approved' && basket.length > 0 && (
                    <p className="text-[11px] text-center text-muted-foreground">
                        {t('posCompleteBeforeSale')}
                    </p>
                )}
            </div>
        </div>
    );
}
