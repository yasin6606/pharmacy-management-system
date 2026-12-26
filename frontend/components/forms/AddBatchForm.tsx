'use client';
import {useEffect, useState} from 'react';
import {useForm} from 'react-hook-form';
import {zodResolver} from '@hookform/resolvers/zod';
import {z} from 'zod';
import {useTranslations} from 'next-intl';
import {Input} from '@/components/ui/Input';
import {Button} from '@/components/ui/Button';
import {Select} from '@/components/ui/Select';
import {useApi} from "@/hooks/useAPI";
import {Branch} from '@/types';
import {fetchAllPages} from '@/lib/fetchAllPages';
import {Spinner} from '@/components/ui/Spinner';

const addBatchSchema = z.object({
    branchId: z.string().uuid(),
    expirationDate: z.string().min(1),
    count: z.number().int().min(0),
    isOffer: z.boolean(),
    exchangedQuantity: z.number().int().min(0),
    purchasePrice: z.number().positive().optional().nullable(),
    sellingPrice: z.number().positive().optional().nullable(),
});

/** A blank price means "not set", not NaN */
const optionalNumber = (value: unknown) =>
    value === '' || value === null || value === undefined ? undefined : Number(value);

type AddBatchFormData = z.infer<typeof addBatchSchema>;

interface AddBatchFormProps {
    drugId: string;
    onSuccess: () => void;
    onCancel: () => void;
}

export function AddBatchForm({drugId, onSuccess, onCancel}: AddBatchFormProps) {
    const t = useTranslations('inventory');
    const commonT = useTranslations('common');
    const v = useTranslations('validation');
    const [submitting, setSubmitting] = useState(false);
    const [branches, setBranches] = useState<Branch[]>([]);
    const [loadingBranches, setLoadingBranches] = useState(true);

    const {get, post} = useApi();

    const {
        register,
        handleSubmit,
        formState: {errors},
        reset,
    } = useForm<AddBatchFormData>({
        resolver: zodResolver(addBatchSchema),
        defaultValues: {
            branchId: '',
            expirationDate: '',
            count: 0,
            isOffer: false,
            exchangedQuantity: 0,
            purchasePrice: undefined,
            sellingPrice: undefined,
        },
    });

    useEffect(() => {
        fetchAllPages<Branch>(get, '/branches')
            .then((items) => items && setBranches(items))
            .finally(() => setLoadingBranches(false));
    }, [get]);

    const onSubmit = async (data: AddBatchFormData) => {
        setSubmitting(true);
        try {
            // Ensure all numbers are sent as numbers (string → number conversion done by react-hook-form via valueAsNumber)
            const payload = {
                ...data,
                drugId,
                count: Number(data.count),
                exchangedQuantity: Number(data.exchangedQuantity),
                purchasePrice: data.purchasePrice ? Number(data.purchasePrice) : undefined,
                sellingPrice: data.sellingPrice ? Number(data.sellingPrice) : undefined,
            };
            // On failure useApi has shown the reason; keep the form open with its values
            if ((await post('/inventory/batches', payload)) === undefined) return;
            reset();
            onSuccess();
        } finally {
            setSubmitting(false);
        }
    };

    if (loadingBranches) {
        return (
            <div className="flex justify-center py-8">
                <Spinner/>
            </div>
        );
    }

    const branchOptions = branches.map((b) => ({value: b.id, label: b.name}));

    return (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <Select
                label={t('branch')}
                options={branchOptions}
                {...register('branchId')}
                error={errors.branchId && v('selectOption')}
            />

            <Input
                label={t('expirationDate')}
                type="date"
                {...register('expirationDate')}
                error={errors.expirationDate && v('required')}
            />

            <Input
                label={t('stock')}
                type="number"
                min={0}
                {...register('count', {valueAsNumber: true})}
                error={errors.count && v('wholeNumber')}
            />

            <Input
                label={t('purchasePrice')}
                type="number"
                step="0.01"
                min={0}
                {...register('purchasePrice', {setValueAs: optionalNumber})}
                error={errors.purchasePrice && v('positiveOrBlank')}
            />

            <Input
                label={t('sellingPrice')}
                type="number"
                step="0.01"
                min={0}
                {...register('sellingPrice', {setValueAs: optionalNumber})}
                error={errors.sellingPrice && v('positiveOrBlank')}
            />

            <div className="flex items-center gap-2">
                <input
                    type="checkbox"
                    id="isOffer"
                    {...register('isOffer')}
                    className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
                />
                <label htmlFor="isOffer" className="text-sm font-medium text-foreground">
                    {t('offer')}
                </label>
            </div>

            <Input
                label={t('exchangedQuantity')}
                type="number"
                min={0}
                {...register('exchangedQuantity', {valueAsNumber: true})}
                error={errors.exchangedQuantity && v('wholeNumber')}
            />

            <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={onCancel} disabled={submitting}>
                    {commonT('cancel')}
                </Button>
                <Button type="submit" disabled={submitting}>
                    {submitting ? commonT('saving') : t('addBatch')}
                </Button>
            </div>
        </form>
    );
}
