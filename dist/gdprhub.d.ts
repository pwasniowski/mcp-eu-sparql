export declare const GDPRHUB_API = "https://gdprhub.eu/api.php";
export declare const GDPRHUB_UA = "mcp-eu-sparql (https://github.com/pwasniowski/mcp-eu-sparql)";
export type GdprhubMatch = "fulltext" | "title" | "title_partial" | "category";
export interface GdprhubHit {
    title: string;
    pageid?: number;
    snippet?: string;
    timestamp?: string;
    match: GdprhubMatch;
    category?: string;
}
export declare function normalize(s: string): string;
export declare function queryTokens(query: string): string[];
export declare function matchTitles(titles: string[], query: string, limit: number): {
    title: string;
    partial: boolean;
}[];
export declare function articleCategoryPrefix(query: string): string | null;
export declare function authorityCandidates(query: string): string[];
export declare function stripTags(s: string): string;
export declare function fulltextSearch(query: string, limit: number): Promise<{
    hits: GdprhubHit[];
    totalHits: number;
}>;
export declare function allTitles(): Promise<string[]>;
export declare function categoryHits(query: string, limit: number): Promise<GdprhubHit[]>;
export declare function fillDescriptions(hits: GdprhubHit[]): Promise<void>;
export interface GdprhubResult {
    hits: GdprhubHit[];
    fulltextTotal: number;
    fallbackUsed: boolean;
}
export declare function searchGdprhub(query: string, limit: number): Promise<GdprhubResult>;
//# sourceMappingURL=gdprhub.d.ts.map