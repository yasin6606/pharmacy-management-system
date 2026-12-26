import {redirect} from '@/navigation';

/** Old address: sales are recorded from the patient tabs on /sales. */
export default async function NewSalePage({params}: {params: Promise<{locale: string}>}) {
    const {locale} = await params;
    redirect({href: '/sales', locale});
}
