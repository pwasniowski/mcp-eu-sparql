export interface SparqlBinding {
    [key: string]: {
        type: string;
        value: string;
    } | undefined;
}
export interface SparqlResponse {
    head: {
        vars: string[];
    };
    results: {
        bindings: SparqlBinding[];
    };
    incomplete?: boolean;
}
export interface EuCitation {
    title: string;
    url: string;
    snippet?: string;
    celex?: string;
    ecli?: string;
    publication_date?: string;
    document_type?: string;
    license?: string;
    title_language?: string;
    match?: string;
}
export declare function eurLexUrl(celex: string, lang?: string): string;
export declare function shortTypeFromUri(uri: string): string;
export interface MergedRow {
    key: string;
    celex?: string;
    ecli?: string;
    date?: string;
    types: string[];
    title?: string;
    titleLang?: string;
}
export declare function dedupeRows(rows: SparqlBinding[]): MergedRow[];
export declare function applyAnyLanguageTitles(rows: MergedRow[], bindings: SparqlBinding[]): MergedRow[];
export declare function isCorrigendum(m: MergedRow): boolean;
export declare function primaryType(m: MergedRow): string | undefined;
export declare function typeLabel(m: MergedRow): string;
export declare function buildCitations(rows: SparqlBinding[] | MergedRow[], lang: string): EuCitation[];
export declare function formatRows(rows: SparqlBinding[] | MergedRow[], header: string, lang?: string): string;
export declare const GDPRHUB_LICENSE = "CC BY-NC-SA 4.0";
export interface GdprhubSearchResult {
    ns: number;
    title: string;
    pageid: number;
    snippet: string;
    timestamp?: string;
}
export interface GdprhubSearchResponse {
    query?: {
        searchinfo?: {
            totalhits?: number;
        };
        search?: GdprhubSearchResult[];
    };
}
export declare function gdprhubPageUrl(title: string): string;
export declare function stripHtml(s: string): string;
export declare function buildGdprhubCitations(data: GdprhubSearchResponse): {
    citations: EuCitation[];
    totalHits: number;
};
export declare function formatGdprhubRows(data: GdprhubSearchResponse, header: string): string;
export interface GdprhubHitLike {
    title: string;
    snippet?: string;
    timestamp?: string;
    match: string;
    category?: string;
}
export declare function formatGdprhubHits(res: {
    hits: GdprhubHitLike[];
    fulltextTotal: number;
    fallbackUsed: boolean;
}, header: string): string;
//# sourceMappingURL=format.d.ts.map