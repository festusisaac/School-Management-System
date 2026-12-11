import { findGradeBand } from '../utils/grade.util';

describe('findGradeBand', () => {
    const grades = [
        { name: 'A', minScore: 80, maxScore: 100, remark: 'EXCELLENT' },
        { name: 'B', minScore: 70, maxScore: 79, remark: 'VERY GOOD' },
        { name: 'C', minScore: 60, maxScore: 69, remark: 'GOOD' },
        { name: 'D', minScore: 50, maxScore: 59, remark: 'FAIR' },
        { name: 'F', minScore: 0, maxScore: 49, remark: 'VERY POOR' },
    ];

    it.each([
        [71.5, 'B'],
        [70, 'B'],
        [79, 'B'],
        [79.5, 'B'], // falls between 79 and 80 — previously matched nothing
        [69.5, 'C'],
        [80, 'A'],
        [100, 'A'],
        [49.5, 'F'],
        [0, 'F'],
    ])('grades %p as %s', (score, expected) => {
        expect(findGradeBand(grades, score)?.name).toBe(expected);
    });

    it('accepts scores and bands stored as strings', () => {
        const stringGrades = grades.map(g => ({ ...g, minScore: String(g.minScore), maxScore: String(g.maxScore) }));
        expect(findGradeBand(stringGrades, '71.50')?.name).toBe('B');
    });

    it('does not depend on the order bands were entered in', () => {
        expect(findGradeBand([...grades].reverse(), 59.5)?.name).toBe('D');
    });

    it('returns undefined below the lowest band or for invalid input', () => {
        expect(findGradeBand([{ name: 'P', minScore: 40, maxScore: 100 }], 39.5)).toBeUndefined();
        expect(findGradeBand(grades, NaN)).toBeUndefined();
        expect(findGradeBand(undefined, 50)).toBeUndefined();
    });
});
