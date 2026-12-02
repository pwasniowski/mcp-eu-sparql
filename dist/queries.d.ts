export declare const PREFIXES = "\nPREFIX cdm: <http://publications.europa.eu/ontology/cdm#>\nPREFIX dc:  <http://purl.org/dc/elements/1.1/>\nPREFIX xsd: <http://www.w3.org/2001/XMLSchema#>\n";
export declare const RESOURCE_TYPES: Record<string, string>;
export declare const CJEU_TYPES: readonly ["JUDG", "ORDER", "OPIN_AG"];
export declare const TYPE_FAMILIES: Record<string, string[]>;
export declare function typeFamilyUris(short: string): string[] | null;
export declare const CORRIGENDUM_URI: string;
export declare function titleOptionals(lang: string): string;
export declare function rawRowLimit(limit: number): number;
export declare function sparqlEscape(value: string): string;
export declare function searchByCelexQuery(celex: string, lang: string): string;
export declare function searchByDateRangeQuery(dateFrom: string, dateTo: string, typeUris: string[] | string | null, lang: string, limit: number, includeCorrigenda?: boolean): string;
export declare function freeTextExpression(keyword: string): string | null;
export declare function searchCjeuQuery(dateFrom: string | null, dateTo: string | null, documentType: string | null, keyword: string | null, lang: string, limit: number): string;
export declare function searchCjeuByEcliQuery(ecli: string, lang: string): string;
export declare function anyLanguageTitlesQuery(celexes: string[]): string;
export declare function caseNumberCelexCandidates(query: string, documentType?: string | null): string[] | null;
export declare function searchByCelexListQuery(celexes: string[], lang: string): string;
//# sourceMappingURL=queries.d.ts.map