declare module 'bidi-js' {
    interface EmbeddingLevels {
        levels: Uint8Array;
        paragraphs: {start: number; end: number; level: number}[];
    }
    export default function bidiFactory(): {
        getEmbeddingLevels(text: string, direction?: 'ltr' | 'rtl' | 'auto'): EmbeddingLevels;
        getMirroredCharacter(char: string): string | null;
    };
}
