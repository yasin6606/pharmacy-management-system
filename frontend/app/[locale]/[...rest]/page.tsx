import {notFound} from 'next/navigation';

/** Unknown addresses get the translated not-found page of this locale. */
export default function CatchAllPage() {
    notFound();
}
