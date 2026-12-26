import en from '@/messages/en.json';

/** Stand-in for next-intl's useTranslations that reads the real English catalog. */
export function translator(namespace: string) {
    return (key: string, values: Record<string, unknown> = {}) => {
        const text = key
            .split('.')
            .reduce<any>((node, part) => node?.[part], (en as Record<string, unknown>)[namespace]);
        if (typeof text !== 'string') throw new Error(`Missing message ${namespace}.${key}`);
        return text.replace(/\{(\w+)\}/g, (_, name) => String(values[name]));
    };
}
