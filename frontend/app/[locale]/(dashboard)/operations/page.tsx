'use client';

import {useCallback, useEffect, useState} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {formatDateTime} from '@/lib/date';
import {useApi} from '@/hooks/useAPI';
import {Button} from '@/components/ui/Button';
import {Input} from '@/components/ui/Input';
import {Card} from '@/components/ui/Card';
import {useAuth} from '@/context/AuthContext';
import {useRole} from '@/hooks/useRole';
import {formatIRR, parseIRR} from '@/lib/currency';

export default function OperationsPage() {
    const t = useTranslations('operations');
    const locale = useLocale() as 'fa' | 'en';
    const {get, post} = useApi();
    const {user} = useAuth();
    const {isJunior, isManager, isAccountant} = useRole();
    const salesT = useTranslations('sales');
    const hasBranch = Boolean(user?.currentBranchId);
    const canViewAudit = isManager || isAccountant;
    const [shift, setShift] = useState<any>(null);
    const [alerts, setAlerts] = useState<any>(null);
    const [reorder, setReorder] = useState<any[]>([]);
    const [barcode, setBarcode] = useState('');
    const [barcodeResult, setBarcodeResult] = useState<any>(null);
    const [closingCash, setClosingCash] = useState('');
    const [openingFloat, setOpeningFloat] = useState('0');
    const [cashError, setCashError] = useState('');
    const [audit, setAudit] = useState<any[]>([]);
    const [backup, setBackup] = useState<any>(null);

    const refresh = useCallback(async () => {
        if (hasBranch) {
            const s = await get<any>('/ops/shifts/current');
            setShift(s);
            const a = await get<any>('/ops/alerts/stock?days=30');
            setAlerts(a);
            if (!isJunior) {
                const r = await get<any>('/ops/reorder-suggestions');
                setReorder(Array.isArray(r) ? r : r?.items || []);
            }
        }
        if (canViewAudit) {
            const ad = await get<any>('/ops/audit?limit=20');
            setAudit(ad?.items || []);
        }
    }, [get, canViewAudit, hasBranch, isJunior]);

    useEffect(() => {
        refresh();
    }, [refresh]);

    const openShift = async () => {
        const amount = parseIRR(openingFloat);
        setCashError(amount === null ? t('invalidAmount') : '');
        if (amount === null) return;
        if ((await post('/ops/shifts/open', {openingFloat: amount})) === undefined) return;
        await refresh();
    };

    const closeShift = async () => {
        if (!shift?.id) return;
        const amount = parseIRR(closingCash);
        setCashError(amount === null ? t('invalidAmount') : '');
        if (amount === null) return;
        const closed = await post(`/ops/shifts/${shift.id}/close`, {closingCashCounted: amount});
        if (closed === undefined) return;
        setClosingCash('');
        await refresh();
    };

    const lookupBarcode = async () => {
        const data = await get<any>(`/ops/barcode/${encodeURIComponent(barcode)}`);
        setBarcodeResult(data);
    };

    const loadBackup = async () => {
        const data = await get<any>('/ops/backup-info');
        setBackup(data);
    };

    return (
        <div className="p-4 sm:p-6 space-y-4">
            <h1 className="page-title text-xl">{t('title')}</h1>

            {!hasBranch && (
                <Card className="p-6 text-center text-muted-foreground">
                    <p>{salesT('noBranchAssigned')}</p>
                    {!isManager && <p>{salesT('contactManager')}</p>}
                </Card>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {hasBranch && <Card className="p-4 space-y-3">
                    <h2 className="font-semibold">{t('cashShift')}</h2>
                    {shift ? (
                        <div className="text-sm space-y-1">
                            <p>{t('status')}: <b>{shift.status}</b></p>
                            <p>{t('opened')}: {formatDateTime(shift.openedAt, locale)}</p>
                            <p>{t('openingFloat')}: {formatIRR(shift.openingFloat, locale)}</p>
                            <Input
                                placeholder={t('closingCashCounted')}
                                error={cashError}
                                value={closingCash}
                                onChange={(e) => setClosingCash(e.target.value)}
                            />
                            <Button onClick={closeShift}>{t('closeShift')}</Button>
                        </div>
                    ) : (
                        <div className="space-y-2">
                            <Input
                                placeholder={t('openingFloatPlaceholder')}
                                error={cashError}
                                value={openingFloat}
                                onChange={(e) => setOpeningFloat(e.target.value)}
                            />
                            <Button onClick={openShift}>{t('openShift')}</Button>
                        </div>
                    )}
                </Card>}

                <Card className="p-4 space-y-3">
                    <h2 className="font-semibold">{t('barcodeLookup')}</h2>
                    <div className="flex gap-2">
                        <Input
                            placeholder={t('barcodePlaceholder')}
                            value={barcode}
                            onChange={(e) => setBarcode(e.target.value)}
                        />
                        <Button onClick={lookupBarcode}>{t('lookup')}</Button>
                    </div>
                    {barcodeResult && (
                        <pre className="text-xs overflow-auto max-h-40 bg-black/5 dark:bg-white/5 p-2 rounded">
                            {JSON.stringify(barcodeResult, null, 2)}
                        </pre>
                    )}
                </Card>

                {hasBranch && <Card className="p-4 space-y-2">
                    <h2 className="font-semibold">{t('stockAlerts')}</h2>
                    <p className="text-xs text-muted-foreground">
                        {t('lowStock')}: {alerts?.lowStock?.length ?? 0} · {t('nearExpiry')}:{' '}
                        {alerts?.nearExpiry?.length ?? 0}
                    </p>
                    <ul className="text-sm max-h-40 overflow-auto space-y-1">
                        {(alerts?.lowStock || []).slice(0, 8).map((x: any) => (
                            <li key={x.batchId}>
                                {x.drugName}: {x.count} (≥ {x.minStockLevel})
                            </li>
                        ))}
                    </ul>
                </Card>}

                {hasBranch && !isJunior && <Card className="p-4 space-y-2">
                    <h2 className="font-semibold">{t('reorderSuggestions')}</h2>
                    <ul className="text-sm max-h-40 overflow-auto space-y-1">
                        {reorder.slice(0, 10).map((x: any) => (
                            <li key={x.drugId}>
                                {x.name}: {t('onHand')} {x.onHand}, {t('orderApprox')} {x.suggestedOrderQty}
                            </li>
                        ))}
                        {reorder.length === 0 && <li>{t('noSuggestions')}</li>}
                    </ul>
                </Card>}

                {canViewAudit && (
                    <Card className="p-4 space-y-2 lg:col-span-2">
                        <div className="flex items-center justify-between">
                            <h2 className="font-semibold">{t('auditLog')}</h2>
                            {isManager && (
                                <Button variant="outline" size="sm" onClick={loadBackup}>
                                    {t('backupInfo')}
                                </Button>
                            )}
                        </div>
                        <ul className="text-xs max-h-48 overflow-auto space-y-1 font-mono">
                            {audit.map((a: any) => (
                                <li key={a.id}>
                                    {a.createdAt} · {a.action} · {a.entityType}/{a.entityId}
                                </li>
                            ))}
                        </ul>
                        {backup && (
                            <pre className="text-xs bg-black/5 dark:bg-white/5 p-2 rounded overflow-auto">
                                {JSON.stringify(backup, null, 2)}
                            </pre>
                        )}
                    </Card>
                )}
            </div>
        </div>
    );
}
