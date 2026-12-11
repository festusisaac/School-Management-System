export interface GradeBand {
    name: string;
    minScore: number | string;
    maxScore: number | string;
    remark?: string;
    gpa?: number;
}

/**
 * Finds the grade band for a score.
 *
 * Bands are usually set up with whole numbers (e.g. 60-69, 70-79), which leaves
 * gaps such as 69.5 between them. Instead of requiring score <= maxScore, each
 * band covers everything from its minScore up to the next band's minScore, so
 * a fractional score always falls into the band it has reached.
 */
export function findGradeBand<T extends GradeBand>(grades: T[] | null | undefined, rawScore: number | string): T | undefined {
    if (!Array.isArray(grades) || grades.length === 0) return undefined;

    const score = Number(rawScore);
    if (!Number.isFinite(score)) return undefined;

    const sorted = grades
        .filter(g => Number.isFinite(Number(g.minScore)))
        .sort((a, b) => Number(b.minScore) - Number(a.minScore));

    return sorted.find(g => score >= Number(g.minScore));
}
