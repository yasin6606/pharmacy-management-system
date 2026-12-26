import bidiFactory from 'bidi-js';

const bidi = bidiFactory();
/** Digits run left to right, but the font engine takes these for right-to-left text. */
const PERSIAN_DIGITS = /([\u0660-\u066C\u06F0-\u06F9]+)/;
const RTL_LETTER = /[\u0590-\u065F\u066E-\u06EF\u06FA-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;

/**
 * Split one line into runs in the order they are drawn, left to right.
 * pdfkit places words left to right whatever the script, so mixed or Persian text needs this.
 * Each run keeps its letters in reading order: the font engine joins and reverses Persian itself.
 */
export function visualRuns(line: string): string[] {
    if (!line) return [];
    const {levels} = bidi.getEmbeddingLevels(line, 'auto');

    const runs: {text: string; level: number}[] = [];
    for (let i = 0; i < line.length; i++) {
        const last = runs[runs.length - 1];
        const level = levels[i];
        const char = level % 2 ? (bidi.getMirroredCharacter(line[i]) ?? line[i]) : line[i];
        if (last && last.level === level) last.text += char;
        else runs.push({text: char, level});
    }

    // Unicode rule L2: from the highest level down, reverse every stretch at or above it
    const highest = Math.max(...runs.map((r) => r.level));
    for (let level = highest; level > 0; level--) {
        for (let start = 0; start < runs.length; start++) {
            if (runs[start].level < level) continue;
            let end = start;
            while (end < runs.length && runs[end].level >= level) end++;
            runs.splice(start, end - start, ...runs.slice(start, end).reverse());
            start = end;
        }
    }

    // The font engine guesses direction from the letters; pre-reverse what it would get wrong
    const reversed = (text: string) => Array.from(text).reverse().join('');
    return runs.flatMap(({text, level}) => {
        if (level % 2) return [RTL_LETTER.test(text) ? text : reversed(text)];
        return text
            .split(PERSIAN_DIGITS)
            .filter(Boolean)
            .map((part) => (PERSIAN_DIGITS.test(part) ? reversed(part) : part));
    });
}
