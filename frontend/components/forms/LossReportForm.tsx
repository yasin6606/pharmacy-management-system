'use client';
import {useEffect, useState} from 'react';
import {useForm} from 'react-hook-form';
import {zodResolver} from '@hookform/resolvers/zod';
import {z} from 'zod';
import {useTranslations} from 'next-intl';
import {useAuth} from '@/context/AuthContext';
import {Input} from '@/components/ui/Input';
import {Button} from '@/components/ui/Button';
import {Select} from '@/components/ui/Select';
import {useApi} from '@/hooks/useAPI';
import {Drug} from '@/types';
import {fetchAllPages} from '@/lib/fetchAllPages';
import {Spinner} from '@/components/ui/Spinner';

const lossReportSchema = z.object({
    drugId: z.string().uuid(),
    quantity: z.number().int().positive(),
    reason: z.string().min(1),
});

type LossReportFormData = z.infer<typeof lossReportSchema>;

interface LossReportFormProps {
    onSuccess: () => void;
    onCancel: () => void;
}

export function LossReportForm({onSuccess, onCancel}: LossReportFormProps) {
    const t = useTranslations('lossReports');
    const commonT = useTranslations('common');
    const v = useTranslations('validation');
    const {user} = useAuth();
    const [submitting, setSubmitting] = useState(false);
    const [drugs, setDrugs] = useState<Drug[]>([]);
    const [loadingDrugs, setLoadingDrugs] = useState(true);

    const {get, post} = useApi();

    const {
        register,
        handleSubmit,
        formState: {errors},
        reset,
    } = useForm<LossReportFormData>({
        resolver: zodResolver(lossReportSchema),
        defaultValues: {drugId: '', quantity: 0, reason: ''},
    });

    useEffect(() => {
        fetchAllPages<Drug>(get, '/inventory/drugs')
            .then((items) => items && setDrugs(items))
            .finally(() => setLoadingDrugs(false));
    }, [get]);

    const onSubmit = async (data: LossReportFormData) => {
        setSubmitting(true);
        try {
            const result = await post('/loss-reports', {
                ...data,
                reportedById: user?.id,
                branchId: user?.currentBranchId,
                quantity: Number(data.quantity),   // ensure number
            });
            // On failure useApi has shown the reason; keep the form open with its values
            if (result === undefined) return;
            reset();
            onSuccess();
        } finally {
            setSubmitting(false);
        }
    };

    if (loadingDrugs) {
        return (
            <div className="flex justify-center py-8">
                <Spinner/>
            </div>
        );
    }

    const drugOptions = drugs.map((d) => ({value: d.id, label: d.name}));

    return (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <Select
                label={t('selectDrug')}
                options={drugOptions}
                {...register('drugId')}
                error={errors.drugId && v('selectOption')}
            />

            <Input
                label={t('quantity')}
                type="number"
                min={1}
                {...register('quantity', {valueAsNumber: true})}
                error={errors.quantity && v('positiveWhole')}
            />

            <Input
                label={t('reason')}
                {...register('reason')}
                error={errors.reason && v('required')}
                placeholder={t('reasonPlaceholder')}
            />

            <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={onCancel} disabled={submitting}>
                    {commonT('cancel')}
                </Button>
                <Button type="submit" disabled={submitting}>
                    {submitting ? commonT('submitting') : t('reportLoss')}
                </Button>
            </div>
        </form>
    );
}
