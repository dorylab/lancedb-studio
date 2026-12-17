export type Point = [string, number, number, number, string | number | null];
export type ColumnStats = {
    name: string;
    missing: number;
    invalid: number;
    zeros: number;
    repeated: number;
    seen: number;
    min?: number;
    max?: number;
    mean?: number;
    bins: number[];
    top: [string, number][];
    issues: Record<'missing' | 'invalid' | 'zeros' | 'repeated', string[]>;
    unit: 'value' | 'norm' | 'bytes';
};
export type AnalysisResult = {
    count: number;
    total: number;
    elapsed: number;
    points: Point[];
    stats: ColumnStats[];
    invalid: string[];
};
export type AnalysisResponse = { jobId: string; progress: number; result?: AnalysisResult; cancelled?: boolean };
