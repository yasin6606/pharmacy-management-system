'use client';
import {useState, useEffect, useMemo, useCallback} from 'react';
import {useTranslations, useLocale} from 'next-intl';
import {useApi} from '@/hooks/useAPI';
import {useAuth} from '@/context/AuthContext';
import {DrugBatch} from '@/types';
import {Input} from '@/components/ui/Input';
import {Button} from '@/components/ui/Button';
import {Spinner} from '@/components/ui/Spinner';
import {Search, Plus, Minus, X, CreditCard, CheckCircle2} from 'lucide-react';
import {useFranchise} from '@/hooks/useFranchise';
import {InsuranceProvider, PaymentMethod, SaleAttempt, TabPayment, isPosLocked, useSalesTabs} from '@/context/SalesTabsContext';
import {isExpired} from '@/lib/date';
import {formatIRR} from '@/lib/currency';
import {ApiError, apiGet, apiPost} from '@/lib/api';
import {uuid} from '@/lib/uuid';
import {Link} from '@/navigation';

/** The server refused the sale, so nothing was saved. Anything else leaves the outcome unknown. */
const isDefiniteRefusal = (error: unknown) =>
    error instanceof ApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    ![401, 408, 429].includes(error.status);

const chargeStarted = (charge: {referenceCode?: string; amount?: number}): Partial<TabPayment> => ({
    busy: false,
    posStatus: 'pending',
    posReference: charge.referenceCode ?? '',
    posAmount: Number(charge.amount),
});
const CHARGE_NOT_STARTED: Partial<TabPayment> = {
    busy: false,
    posStatus: 'failed',
    posError: 'start',
    posAmount: 0,
    posRequestId: '',
};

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
    const {get, handleError} = useApi();
    const {getBasket, updateBasket, getPayment, updatePayment} = useSalesTabs();

    const basket = getBasket(tabId);
    const payment = getPayment(tabId);
    const {method, insuranceProvider, insuranceMemberId, posStatus, posReference, posRequestId, posAmount, saleError, saleAttempt, busy} =
        payment;
    const unresolved = !busy && Boolean(saleAttempt?.unresolved);

    // The terminal was told a fixed amount, so nothing that changes the total may move under it.
    // A request in flight (starting a charge, saving the sale) needs the same protection.
    // While a sale's outcome is unknown, editing could turn its retry into a different sale.
    // An earlier version of this basket was saved: this tab must not sell it again.
    const recorded = saleError === 'recorded';
    const locked = busy || unresolved || recorded || isPosLocked(payment);

    const [batches, setBatches] = useState<DrugBatch[]>([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [confirmRelease, setConfirmRelease] = useState(false);
    const [confirmUnlock, setConfirmUnlock] = useState(false);

    const pricing = useFranchise();
    const {coveragePercent, franchiseFee} = pricing;

    const branchId = user?.currentBranchId;
    const loadBatches = useCallback(async () => {
        const data = branchId
            ? await get<DrugBatch[]>(`/inventory/branches/${branchId}/inventory`)
            : undefined;
        if (data) setBatches(data);
        setLoading(false);
    }, [branchId, get]);

    useEffect(() => {
        loadBatches();
    }, [loadBatches]);

    // The basket may hold old prices or stock; use the ones just loaded. This also applies under
    // a card charge: the server bills current prices, so a difference has to show as a mismatch.
    useEffect(() => {
        if (busy || unresolved || batches.length === 0) return;
        const fresh = new Map(batches.map((b) => [b.id, b]));
        updateBasket(tabId, (items) => items.map((i) => ({...i, batch: fresh.get(i.batch.id) ?? i.batch})));
    }, [batches, busy, unresolved, tabId, updateBasket]);

    const filteredBatches = useMemo(() => {
        const inStock = batches.filter((b) => b.count > 0);
        if (!search.trim()) return inStock;
        const q = search.toLowerCase();
        return inStock.filter(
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
                if (i.batch.id !== batchId || quantity < 1) return i;
                // Stock may have dropped below the basket; reducing must still work
                if (delta > 0 && quantity > i.batch.count) return i;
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
        updatePayment(tabId, {method: next, posStatus: 'idle', posReference: '', posAmount: 0, posError: '', saleError: ''});
    };

    const initiatePos = async () => {
        if (busy || !pricing.ready || patientShare <= 0 || basket.length === 0) return;
        const requestId = uuid();
        // Stored before asking: after a refresh or a lost reply the charge can still be found
        updatePayment(tabId, {
            busy: true,
            posError: '',
            posStatus: 'starting',
            posRequestId: requestId,
            posAmount: patientShare,
        });
        try {
            const charge = await apiPost<{referenceCode: string; amount: number}>('/integrations/pos/initiate', {
                amount: patientShare,
                requestId,
            });
            updatePayment(tabId, chargeStarted(charge));
        } catch (error) {
            handleError(error);
            const refused =
                isDefiniteRefusal(error) || (error instanceof ApiError && error.code === 'POS_START_REJECTED');
            updatePayment(tabId, refused ? CHARGE_NOT_STARTED : {busy: false, posError: 'startCheck'});
        }
    };

    /** Ask what became of a charge whose start was interrupted. This never starts a new one. */
    const checkCharge = useCallback(async () => {
        updatePayment(tabId, {busy: true, posError: ''});
        try {
            const found = await apiGet<{status: string; referenceCode?: string; amount?: number}>(
                `/integrations/pos/requests/${posRequestId}`
            );
            updatePayment(
                tabId,
                found.status === 'started'
                    ? chargeStarted(found)
                    : found.status === 'failed'
                      ? CHARGE_NOT_STARTED
                      : {busy: false, posError: 'startCheck'}
            );
        } catch (error) {
            const unknown = error instanceof ApiError && error.status === 404;
            if (!unknown) handleError(error);
            updatePayment(tabId, {busy: false, posError: unknown ? 'startUnknown' : 'startCheck'});
        }
    }, [tabId, posRequestId, updatePayment, handleError]);

    // The page was refreshed while a charge was starting: look it up without being asked
    const interrupted = posStatus === 'starting' && !busy && !payment.posError;
    useEffect(() => {
        if (interrupted) checkCharge();
    }, [interrupted, checkCharge]);

    /** The cashier has checked the terminal: nothing was charged. */
    const dropUnknownCharge = () =>
        updatePayment(tabId, {posStatus: 'idle', posError: '', posAmount: 0, posRequestId: ''});

    const confirmPos = async () => {
        if (busy || !posReference) return;
        updatePayment(tabId, {busy: true, posError: ''});
        let data: {success: boolean} | undefined;
        try {
            data = await apiPost('/integrations/pos/confirm', {referenceCode: posReference, approved: true});
        } catch (error) {
            if (error instanceof ApiError && error.status === 404) {
                // The server no longer knows this charge; only the cashier can say what the terminal did
                updatePayment(tabId, {busy: false, posError: 'expired'});
                return;
            }
            handleError(error);
        }
        // The card may have been charged even when we could not record it, so anything but a
        // clear yes leaves the charge pending for the cashier to retry or cancel.
        updatePayment(
            tabId,
            data?.success === true
                ? {busy: false, posStatus: 'approved'}
                : {busy: false, posError: 'confirm'}
        );
    };

    /** The cashier vouches for a charge the server has forgotten. */
    const keepExpiredPos = () => updatePayment(tabId, {posStatus: 'approved', posError: ''});

    /** Cancel a pending charge, or drop an approved one the cashier has refunded on the terminal. */
    const releasePos = async () => {
        if (busy || unresolved || !posReference) return;
        if (saleError === 'posUsed') {
            // The charge pays for another sale: let go of it here, but do not cancel it
            setConfirmRelease(false);
            updatePayment(tabId, {posStatus: 'idle', posReference: '', posAmount: 0, saleError: ''});
            return;
        }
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
                ? {busy: false, posStatus: 'failed', posReference: '', posAmount: 0, posError: 'declined', saleError: recorded ? 'recorded' : ''}
                : {busy: false, posError: 'confirm'}
        );
    };

    const posMismatch = pricing.ready && isPosLocked(payment) && posAmount !== patientShare;

    const hasExpired = basket.some((i) => isExpired(i.batch.expirationDate));

    const canComplete =
        !busy &&
        !unresolved &&
        !recorded &&
        !hasExpired &&
        pricing.ready &&
        basket.length > 0 &&
        !(insuranceProvider !== 'none' && !insuranceMemberId.trim()) &&
        !(method === 'pos' && (posStatus !== 'approved' || posAmount !== patientShare));

    const handleCompleteSale = async () => {
        if (!canComplete) return;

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

        // An unchanged basket keeps its id, so sending it again can only ever record one sale
        const contents = (sale: {items: unknown; payment: unknown}) => JSON.stringify([sale.items, sale.payment]);
        const body = {items, payment: paymentPayload, expectedPatientShare: patientShare};
        const unchanged = saleAttempt && contents(saleAttempt.body) === contents(body);
        const requestId = unchanged ? saleAttempt.requestId : uuid();
        const earlier = saleAttempt?.replaces ?? [];
        // An abandoned attempt may still be saving; naming it lets the server refuse a second sale
        const replaces = saleAttempt && !unchanged ? [...earlier, saleAttempt.requestId].slice(-50) : earlier;
        await sendSale({requestId, replaces, body, unresolved: true});
    };

    const sendSale = async (attempt: SaleAttempt) => {
        // Stored before sending: after a refresh or a lost reply the same request can be repeated
        updatePayment(tabId, {busy: true, saleError: '', saleAttempt: attempt});
        setConfirmUnlock(false);
        try {
            await apiPost('/sales/batch', {
                ...attempt.body,
                requestId: attempt.requestId,
                replacesRequestIds: attempt.replaces ?? [],
            });
            onRemoveTab();
        } catch (error) {
            const refused = isDefiniteRefusal(error);
            const code = error instanceof ApiError ? error.code : undefined;
            const reason =
                code === 'SALE_TOTAL_CHANGED'
                    ? 'total'
                    : code === 'POS_REFERENCE_USED'
                      ? 'posUsed'
                      : code === 'SALE_ALREADY_RECORDED'
                        ? 'recorded'
                        : '';
            if (!reason) handleError(error);
            if (reason === 'total') await Promise.all([loadBatches(), pricing.reload()]);
            updatePayment(tabId, {
                busy: false,
                saleError: reason,
                saleAttempt: {...attempt, unresolved: !refused},
                // With no earlier attempt, the card charge belongs to the recorded sale: no refund is due
                ...(reason === 'recorded' && !attempt.replaces?.length
                    ? {posStatus: 'idle' as const, posReference: '', posAmount: 0}
                    : {}),
            });
        }
    };

    /** The cashier has checked the records: the sale is not there. */
    const unlockUnresolved = () => {
        setConfirmUnlock(false);
        if (saleAttempt) updatePayment(tabId, {saleAttempt: {...saleAttempt, unresolved: false}});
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
                                    disabled={locked || isExpired(batch.expirationDate) || batch.sellingPrice == null}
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
                                            {isExpired(batch.expirationDate)
                                                ? t('expired')
                                                : batch.sellingPrice == null
                                                ? t('noPrice')
                                                : formatIRR(batch.sellingPrice, locale)}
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
                            disabled={busy || unresolved}
                            onChange={(e) => updatePayment(tabId, {customerName: e.target.value})}
                        />
                        <Input
                            label={t('customerFamily')}
                            value={payment.customerFamily}
                            disabled={busy || unresolved}
                            onChange={(e) => updatePayment(tabId, {customerFamily: e.target.value})}
                        />
                        <Input
                            label={t('customerPhone')}
                            value={payment.customerPhone}
                            disabled={busy || unresolved}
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
                                disabled={busy || recorded || hasExpired || !pricing.ready || patientShare <= 0 || basket.length === 0}
                                onClick={initiatePos}
                            >
                                {busy ? c('loading') : t('initiatePos')}
                            </Button>
                        )}
                        {posStatus === 'starting' && (
                            <div className="space-y-2">
                                {payment.posError ? (
                                    <p className="text-xs text-red-500" role="alert">
                                        {payment.posError === 'startUnknown'
                                            ? t('posStartUnknown')
                                            : t('posStartUnclear')}
                                    </p>
                                ) : (
                                    <p className="text-xs text-muted-foreground">{c('loading')}</p>
                                )}
                                <div className="flex flex-wrap gap-2">
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={busy}
                                        onClick={checkCharge}
                                    >
                                        {t('posCheckAgain')}
                                    </Button>
                                    {payment.posError === 'startUnknown' && (
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="danger"
                                            disabled={busy}
                                            onClick={dropUnknownCharge}
                                        >
                                            {t('posNothingCharged')}
                                        </Button>
                                    )}
                                </div>
                            </div>
                        )}
                        {posStatus === 'pending' && (
                            <div className="space-y-2">
                                <p className="text-xs font-mono">{posReference}</p>
                                <p className="text-xs text-amber-600 dark:text-amber-400">{t('posWaiting')}</p>
                                {posMismatch && (
                                    <p className="text-xs text-red-500" role="alert">
                                        {t('posAmountMismatch')}
                                    </p>
                                )}
                                {payment.posError === 'expired' && (
                                    <p className="text-xs text-red-500" role="alert">
                                        {t('posSessionExpired')}
                                    </p>
                                )}
                                {payment.posError === 'confirm' && (
                                    <p className="text-xs text-red-500" role="alert">
                                        {t('posConfirmFailed')}
                                    </p>
                                )}
                                <div className="flex flex-wrap gap-2">
                                    {payment.posError === 'expired' ? (
                                        <Button type="button" size="sm" disabled={busy} onClick={keepExpiredPos}>
                                            <CheckCircle2 className="h-4 w-4" />
                                            {t('posKeepReference')}
                                        </Button>
                                    ) : (
                                        <Button type="button" size="sm" disabled={busy} onClick={confirmPos}>
                                            <CheckCircle2 className="h-4 w-4" />
                                            {t('posTerminalApproved')}
                                        </Button>
                                    )}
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
                                {saleError !== 'posUsed' && posMismatch && (
                                    <p className="text-xs text-red-500" role="alert">
                                        {t('posAmountMismatch')}
                                    </p>
                                )}
                                {confirmRelease ? (
                                    <>
                                        <p className="text-xs text-amber-600 dark:text-amber-400">
                                            {saleError === 'posUsed' ? t('posUsedWarning') : t('posRefundWarning')}
                                        </p>
                                        <div className="flex flex-wrap gap-2">
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="danger"
                                                disabled={busy}
                                                onClick={releasePos}
                                            >
                                                {saleError === 'posUsed' ? t('unlockBasket') : t('posRefunded')}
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
                                        disabled={busy || unresolved}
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
                                    disabled={busy || recorded || hasExpired || !pricing.ready || patientShare <= 0 || basket.length === 0}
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
                            disabled={busy || unresolved}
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
                {hasExpired && !unresolved && (
                    <p className="text-xs text-red-500" role="alert">
                        {t('basketExpired')}
                    </p>
                )}
                {saleError && (
                    <p className="text-xs text-red-500" role="alert">
                        {saleError === 'total'
                            ? t('saleTotalChanged')
                            : recorded
                              ? t('saleAlreadyRecorded')
                              : t('posReferenceUsed')}
                    </p>
                )}
                {unresolved && saleAttempt ? (
                    <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
                        <p className="text-xs" role="alert">
                            {confirmUnlock ? t('saleUnlockWarning') : t('saleUnresolved')}
                        </p>
                        {confirmUnlock ? (
                            <div className="flex flex-wrap items-center gap-2">
                                <Button type="button" size="sm" variant="danger" onClick={unlockUnresolved}>
                                    {t('saleNotRecorded')}
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => setConfirmUnlock(false)}
                                >
                                    {c('back')}
                                </Button>
                                <Link href="/sales/records" className="text-xs underline">
                                    {t('salesRecords')}
                                </Link>
                            </div>
                        ) : (
                            <div className="flex flex-wrap gap-2">
                                <Button type="button" size="sm" onClick={() => sendSale(saleAttempt)}>
                                    {t('saleSendAgain')}
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => setConfirmUnlock(true)}
                                >
                                    {t('unlockBasket')}
                                </Button>
                            </div>
                        )}
                    </div>
                ) : (
                    <Button className="w-full mt-2" onClick={handleCompleteSale} disabled={!canComplete}>
                        {busy && posStatus !== 'pending' ? c('saving') : t('completeSale')}
                    </Button>
                )}
                {method === 'pos' && posStatus !== 'approved' && basket.length > 0 && (
                    <p className="text-[11px] text-center text-muted-foreground">
                        {t('posCompleteBeforeSale')}
                    </p>
                )}
            </div>
        </div>
    );
}
