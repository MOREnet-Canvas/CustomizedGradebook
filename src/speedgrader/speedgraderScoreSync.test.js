// src/speedgrader/speedgraderScoreSync.test.js
/**
 * Unit tests for ScoreSync rubric-save detection and score calculation,
 * covering legacy rubrics and the Enhanced Rubrics tray in SpeedGrader.
 */

import { describe, test, expect, vi } from 'vitest';

vi.mock('../utils/logger.js', () => ({
    logger: { trace: vi.fn(), debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

import { isRubricSubmission, calculateGrade, getScoredPoints, parseSpeedGraderUrl } from './speedgraderScoreSync.js';

describe('isRubricSubmission — REST', () => {
    test('classic SpeedGrader (legacy + Enhanced Rubrics tray) POST to update_rubric_assessment_url', () => {
        const url = 'https://sedalia.instructure.com/courses/40053/rubric_associations/9876/assessments';
        expect(isRubricSubmission(url, 'POST', 'rubric_assessment%5Bcriterion__123%5D%5Bpoints%5D=3')).toEqual({ isRubric: true, type: 'rest' });
    });

    test('relative URL and lowercase method', () => {
        expect(isRubricSubmission('/courses/1/rubric_associations/2/assessments', 'post', '').isRubric).toBe(true);
    });

    test('PUT update of an existing assessment', () => {
        expect(isRubricSubmission('/courses/1/rubric_associations/2/assessments/55', 'PUT', '').isRubric).toBe(true);
    });

    test('public API rubric_assessments route', () => {
        expect(isRubricSubmission('/api/v1/courses/1/rubric_associations/2/rubric_assessments', 'POST', '').isRubric).toBe(true);
        expect(isRubricSubmission('/api/v1/courses/1/rubric_associations/2/rubric_assessments/7', 'PUT', '').isRubric).toBe(true);
    });

    test('shard-prefixed IDs', () => {
        expect(isRubricSubmission('/courses/1~40053/rubric_associations/1~9876/assessments', 'POST', '').isRubric).toBe(true);
    });

    test('ignores GET and unrelated rubric_association routes', () => {
        expect(isRubricSubmission('/courses/1/rubric_associations/2/assessments', 'GET', '').isRubric).toBe(false);
        expect(isRubricSubmission('/courses/1/rubric_associations/2', 'PUT', '').isRubric).toBe(false);
        expect(isRubricSubmission('/courses/1/rubric_associations/2/remind/3', 'POST', '').isRubric).toBe(false);
        expect(isRubricSubmission('/courses/1/rubric_associations/2/assessmentsX', 'POST', '').isRubric).toBe(false);
    });
});

describe('isRubricSubmission — GraphQL', () => {
    const gql = '/api/graphql';

    test('matches by operationName', () => {
        const body = JSON.stringify({ operationName: 'SpeedGrader_SaveRubricAssessment', query: 'mutation SpeedGrader_SaveRubricAssessment { x }' });
        expect(isRubricSubmission(gql, 'POST', body)).toEqual({ isRubric: true, type: 'graphql' });
    });

    test('matches the saveRubricAssessment field when the operation has another name', () => {
        const body = JSON.stringify({
            operationName: 'SubmitAssessment',
            query: 'mutation SubmitAssessment($input: SaveRubricAssessmentInput!) {\n  saveRubricAssessment(input: $input) { submission { _id score } }\n}'
        });
        expect(isRubricSubmission(gql, 'POST', body).isRubric).toBe(true);
    });

    test('does not match rubric queries', () => {
        const body = JSON.stringify({ operationName: 'SpeedGrader_RubricAssessmentsQuery', query: 'query SpeedGrader_RubricAssessmentsQuery { rubricAssessmentsConnection { nodes { _id } } }' });
        expect(isRubricSubmission(gql, 'POST', body).isRubric).toBe(false);
    });

    test('non-string body is tolerated', () => {
        expect(isRubricSubmission(gql, 'POST', undefined).isRubric).toBe(false);
    });
});

describe('calculateGrade', () => {
    // REST submission.rubric_assessment shape (Enhanced Rubrics adds rating_id)
    const ra = {
        _101: { rating_id: 'r1', comments: '', points: 3 },
        _102: { rating_id: 'r2', comments: '', points: 1 },
        _103: { rating_id: null, comments: 'no rating', points: null },
        _104: { rating_id: 'r4', comments: '', points: 4 }
    };

    test('ignores unrated criteria', () => {
        expect(getScoredPoints(ra)).toEqual([3, 1, 4]);
    });

    test('methods', () => {
        expect(calculateGrade(ra, 'min')).toBe(1);
        expect(calculateGrade(ra, 'max')).toBe(4);
        expect(calculateGrade(ra, 'sum')).toBe(8);
        expect(calculateGrade(ra, 'avg')).toBeCloseTo(8 / 3);
    });

    test('returns null (not 0) when no criterion is rated', () => {
        expect(calculateGrade({ _1: { comments: 'x' }, _2: { points: null } }, 'min')).toBeNull();
        expect(calculateGrade({}, 'avg')).toBeNull();
    });

    test('keeps a genuine 0 rating', () => {
        expect(calculateGrade({ _1: { points: 0 }, _2: { points: 3 } }, 'min')).toBe(0);
    });
});

describe('parseSpeedGraderUrl', () => {
    const loc = (search, hash = '') => ({ pathname: '/courses/40053/gradebook/speed_grader', search, hash });

    test('reads course, assignment and student from the query string', () => {
        expect(parseSpeedGraderUrl(loc('?assignment_id=77&student_id=12'))).toEqual({ courseId: '40053', assignmentId: '77', studentId: '12' });
    });

    test('SpeedGrader opened without a student still yields course + assignment', () => {
        expect(parseSpeedGraderUrl(loc('?assignment_id=77'))).toEqual({ courseId: '40053', assignmentId: '77', studentId: null });
    });

    test('falls back to the legacy JSON hash for the student', () => {
        const hash = '#' + encodeURIComponent('{"student_id":"345"}');
        expect(parseSpeedGraderUrl(loc('?assignment_id=77', hash)).studentId).toBe('345');
    });
});
