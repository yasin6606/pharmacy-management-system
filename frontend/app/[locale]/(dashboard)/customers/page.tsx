'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {useTranslations} from 'next-intl';
import {useApi} from '@/hooks/useAPI';
import {Button} from '@/components/ui/Button';
import {Input} from '@/components/ui/Input';
import {Card} from '@/components/ui/Card';
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from '@/components/ui/Table';

type Customer = {
    id: string;
    firstName: string;
    lastName: string;
    phone?: string | null;
    nationalId?: string | null;
    allergies?: string | null;
    defaultInsuranceProvider?: string | null;
    defaultInsuranceMemberId?: string | null;
};

export default function CustomersPage() {
    const t = useTranslations('customers');
    const c = useTranslations('common');
    const salesT = useTranslations('sales');
    const {get, post} = useApi();
    const latestRequest = useRef(0);
    const [items, setItems] = useState<Customer[]>([]);
    const [search, setSearch] = useState('');
    const [form, setForm] = useState({
        firstName: '',
        lastName: '',
        phone: '',
        nationalId: '',
        allergies: '',
        defaultInsuranceProvider: 'none',
        defaultInsuranceMemberId: '',
    });

    const load = useCallback(async () => {
        const request = ++latestRequest.current;
        const data = await get<any>(`/customers?limit=50&search=${encodeURIComponent(search)}`);
        // A slow answer to an earlier search must not replace a newer one
        if (request !== latestRequest.current || !data) return;
        setItems(data.items || []);
    }, [get, search]);

    useEffect(() => {
        const timer = setTimeout(load, 250);
        return () => clearTimeout(timer);
    }, [load]);

    const create = async () => {
        // On failure useApi has shown the reason; keep what was typed
        if ((await post('/customers', form)) === undefined) return;
        setForm({
            firstName: '',
            lastName: '',
            phone: '',
            nationalId: '',
            allergies: '',
            defaultInsuranceProvider: 'none',
            defaultInsuranceMemberId: '',
        });
        await load();
    };

    return (
        <div className="p-4 sm:p-6 space-y-4">
            <h1 className="page-title text-xl">{t('title')}</h1>
            <Card className="p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <Input
                        placeholder={t('firstName')}
                        value={form.firstName}
                        onChange={(e) => setForm({...form, firstName: e.target.value})}
                    />
                    <Input
                        placeholder={t('lastName')}
                        value={form.lastName}
                        onChange={(e) => setForm({...form, lastName: e.target.value})}
                    />
                    <Input
                        placeholder={t('phone')}
                        value={form.phone}
                        onChange={(e) => setForm({...form, phone: e.target.value})}
                    />
                    <Input
                        placeholder={t('nationalId')}
                        value={form.nationalId}
                        onChange={(e) => setForm({...form, nationalId: e.target.value})}
                    />
                    <Input
                        placeholder={t('allergies')}
                        value={form.allergies}
                        onChange={(e) => setForm({...form, allergies: e.target.value})}
                    />
                    <Input
                        placeholder={t('insuranceMemberId')}
                        value={form.defaultInsuranceMemberId}
                        onChange={(e) =>
                            setForm({...form, defaultInsuranceMemberId: e.target.value})
                        }
                    />
                </div>
                <Button onClick={create}>{t('addCustomer')}</Button>
            </Card>

            <div className="flex gap-2">
                <Input
                    placeholder={t('searchPlaceholder')}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                />
                <Button variant="outline" onClick={load}>
                    {c('search')}
                </Button>
            </div>

            <Card className="overflow-x-auto">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead>{t('name')}</TableHead>
                            <TableHead>{t('phone')}</TableHead>
                            <TableHead>{t('nationalId')}</TableHead>
                            <TableHead>{t('allergies')}</TableHead>
                            <TableHead>{t('insurance')}</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {items.map((customer) => (
                            <TableRow key={customer.id}>
                                <TableCell>
                                    {customer.firstName} {customer.lastName}
                                </TableCell>
                                <TableCell>{customer.phone || '—'}</TableCell>
                                <TableCell>{customer.nationalId || '—'}</TableCell>
                                <TableCell>{customer.allergies || '—'}</TableCell>
                                <TableCell>
                                    {salesT(`insuranceProviders.${customer.defaultInsuranceProvider || 'none'}` as any)}{' '}
                                    {customer.defaultInsuranceMemberId || ''}
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </Card>
        </div>
    );
}
