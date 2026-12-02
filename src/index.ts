#!/usr/bin/env node
// MCP server - EU legislation + CJEU case law via Publications Office SPARQL
// (Cellar / EUR-Lex) + GDPRhub (MediaWiki API, decyzje krajowych DPA).
// Stdio transport - wpinany do Patrona przez mcp-servers.json.
//
// Endpointy:
//   - https://publications.europa.eu/webapi/rdf/sparql (Cellar)
//   - https://gdprhub.eu/api.php (MediaWiki, CC BY-NC-SA 4.0)
//
// Tooly:
//   - search_by_celex      - znajdz akt / orzeczenie po sygnaturze CELEX
//   - search_by_date_range - akty z zakresu dat (REG/DIR/DEC + opcjonalnie typ)
//   - search_cjeu          - orzecznictwo CJEU (JUDG/ORDER/OPIN_AG, keyword, daty)
//   - search_cjeu_by_ecli  - orzeczenie CJEU po identyfikatorze ECLI
//   - search_gdprhub       - decyzje krajowych DPA + komentarze RODO (GDPRhub)
//
// Kazda zwrotka zawiera structuredContent.citations - lista obiektow
// { title, url, snippet?, celex?, ecli?, publication_date?, document_type?, license? }.
// Patron czyta to pole automatycznie i wystawia w panelu UI.

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
    CallToolRequestSchema,
    ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

import {
    anyLanguageTitlesQuery,
    caseNumberCelexCandidates,
    searchByCelexListQuery,
    rawRowLimit,
    searchByCelexQuery,
    searchByDateRangeQuery,
    searchCjeuByEcliQuery,
    searchCjeuQuery,
    typeFamilyUris,
} from "./queries.js";
import {
    buildCitations,
    applyAnyLanguageTitles,
    dedupeRows,
    type MergedRow,
    formatGdprhubHits,
    formatRows,
    GDPRHUB_LICENSE,
    gdprhubPageUrl,
    type SparqlResponse,
} from "./format.js";
import { searchGdprhub } from "./gdprhub.js";

// ---------------------------------------------------------------------------
// HTTP clients
// ---------------------------------------------------------------------------

const SPARQL_ENDPOINT = "https://publications.europa.eu/webapi/rdf/sparql";
const HTTP_TIMEOUT_MS = 30000;

async function runSparql(query: string): Promise<SparqlResponse> {
    const params = new URLSearchParams();
    params.set("query", query);
    params.set("format", "application/sparql-results+json");
    params.set("timeout", String(HTTP_TIMEOUT_MS));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS + 5000);
    try {
        const res = await fetch(SPARQL_ENDPOINT, {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded",
                Accept: "application/sparql-results+json",
            },
            body: params.toString(),
            signal: controller.signal,
        });
        if (!res.ok) {
            throw new Error(
                `SPARQL endpoint returned HTTP ${res.status} ${res.statusText}`,
            );
        }
        const json = (await res.json()) as SparqlResponse;
        // Virtuoso "anytime query": po przekroczeniu timeoutu zwraca HTTP 206
        // i CZESCIOWY wynik (x-sql-state S1TAT). Wczesniej traktowane jak pelny.
        if (res.status === 206 || /S1TAT/.test(res.headers.get("x-sql-state") ?? "")) {
            json.incomplete = true;
        }
        return json;
    } finally {
        clearTimeout(timer);
    }
}

const INCOMPLETE_NOTE =
    "\n[uwaga] Endpoint Cellar przerwal zapytanie po limicie czasu i zwrocil NIEPELNY " +
    "wynik (HTTP 206). Brak trafienia nie oznacza braku dokumentu - zawez zakres dat " +
    "lub typ dokumentu, albo uzyj search_by_celex / search_cjeu_by_ecli.";

// Brak tytulu w lang i ENG -> drugi przebieg po tytul w dowolnym jezyku.
// Blad drugiego przebiegu nie psuje wyniku (tytul zostaje pusty).
async function fillMissingTitles(rows: MergedRow[]): Promise<MergedRow[]> {
    const missing = rows.filter((r) => !r.title && r.celex).map((r) => r.celex!);
    if (missing.length === 0) return rows;
    try {
        const data = await runSparql(anyLanguageTitlesQuery(missing));
        return applyAnyLanguageTitles(rows, data.results.bindings);
    } catch {
        return rows;
    }
}

// ---------------------------------------------------------------------------
// Instructions (procedural orchestration) - wstrzykiwane przez Server.
// Drift test (test/drift.mjs) sprawdza spojnosc z TOOLS i ErrorCode.
// Pattern z dograh-hq/dograh v1.31.0 (BSD-2) via mcp-eu-compliance v0.2.0.
// ---------------------------------------------------------------------------

const INSTRUCTIONS = `Ten serwer MCP odpytuje oficjalny endpoint SPARQL Publications Office (publications.europa.eu/webapi/rdf/sparql) i graf wiedzy Cellar (ontologia CDM) oraz API MediaWiki GDPRhub (gdprhub.eu). Zwraca akty prawne UE, orzeczenia CJEU (z CELEX i ECLI) oraz decyzje krajowych organow ochrony danych.

## Kolejnosc wywolan

### Konkretny akt prawny lub orzeczenie
1. \`search_by_celex\` - jesli znasz CELEX (np. RODO=32016R0679, AI Act=32024R1689, DORA=32022R2554, wyrok Schrems II=62018CJ0311). Najszybciej i najpewniej.
2. \`search_cjeu_by_ecli\` - jesli znasz ECLI orzeczenia CJEU (np. ECLI:EU:C:2020:559 = Schrems II). Zwraca CELEX, date, tytul (strony + sygnatura + slowa kluczowe).

### Przeglad legislacji w okresie
3. \`search_by_date_range\` - akty UE z zakresu dat. Opcjonalnie filtruj typ (REG/DIR/DEC/RECO/OPIN; REG obejmuje tez rozporzadzenia wykonawcze i delegowane, analogicznie DIR/DEC). Wyniki sa deduplikowane po CELEX; sprostowania (CORRIGENDUM) sa domyslnie POMIJANE - \`include_corrigenda=true\` je dolacza (oznaczone "CORRIGENDUM (sprostowanie do ...)"). Maks 50 wynikow.

### Orzecznictwo CJEU
4. \`search_cjeu\` - orzeczenia Trybunalu Sprawiedliwosci UE: wyroki (JUDG, 34 tys.), postanowienia (ORDER, 8 tys.), opinie rzecznikow generalnych (OPIN_AG, 14 tys.). Opcjonalny zakres dat, typ dokumentu i \`query\` (keyword w tytule - tytul CJEU zawiera strony, sygnature i slowa kluczowe wyroku). Format CELEX dla CJEU: 6 + rok + kod (CJ=wyrok C, CO=postanowienie, CC=opinia AG) + nr sprawy (np. 62018CJ0311).

### Decyzje krajowych DPA (RODO w praktyce panstw czlonkowskich)
5. \`search_gdprhub\` - wyszukiwanie w GDPRhub (gdprhub.eu, projekt noyb) - decyzje krajowych organow ochrony danych z calej UE + komentarze do artykulow RODO. UWAGA licencja tresci: CC BY-NC-SA 4.0 (niekomercyjna, share-alike) - kazda citation niesie pole \`license\` - przy wykorzystaniu tresci (nie samego linku) uprzedz uzytkownika o ograniczeniu NC. UWAGA: indeks pelnotekstowy GDPRhub jest obecnie (2026-12) praktycznie pusty po stronie serwisu - tool uzupelnia wyniki dopasowaniem po TYTULACH stron (organ, sygnatura, strony) i KATEGORIACH ("Article 33 GDPR", "UODO (Poland)"); pole \`match\` w citation mowi, skad wynik. Szukaj nazwami stron/organow/sygnaturami ("Schrems", "UODO", "C-311/18", "Article 33"), nie opisowo.

## Twarde ograniczenia

- **CELEX/ECLI kluczowe dla cytowalnosci** - odpowiedzi Cellar zawieraja CELEX (i ECLI dla case-law) w \`structuredContent.citations\`. Bez identyfikatora brak cytowalnosci.
- **Wielojezycznosc 24 jezyki UE** - default jezyk POL. Parametr \`lang\` (POL/ENG/FRA/DEU). Gdy brak tytulu w zadanym jezyku, zwracany jest tytul angielski z adnotacja "[EN - brak tytulu w POL]" (w citation: \`title_language: "ENG"\`).
- **Stateless** - kazde wywolanie idzie do zrodla live. NIE cachuj wynikow (akty konsoliduja sie / status sie zmienia). Jedyny wyjatek wewnatrz serwera: lista tytulow GDPRhub (indeks do dopasowania, 6 h w pamieci procesu).
- **Bez scrapingu** - Cellar przez oficjalny SPARQL endpoint, GDPRhub przez oficjalne API MediaWiki.
- **\`structuredContent.citations\`**: title, url, celex?, ecli?, publication_date?, document_type?, snippet?, license?. Cytuj te citations w odpowiedzi koncowej.

## Iteracja po bledach

Tool zwraca \`isError: true\` + tekst z prefixem \`[code]\`. Typowe kody:
- \`missing_arg\` - brakujacy wymagany parametr (celex w search_by_celex; ecli w search_cjeu_by_ecli; query w search_gdprhub; date_from/date_to w search_by_date_range). Przeczytaj inputSchema.
- \`invalid_date\` - data nie w formacie YYYY-MM-DD lub date_to przed date_from.
- \`upstream_error\` - blad endpointu (HTTP, timeout, malformed response). Retry raz przed surface do uzytkownika.
- \`empty_result\` - brak wynikow dla danego CELEX/ECLI/zakresu. Zwery zewnetrznym katalogiem (eur-lex.europa.eu / curia.europa.eu / gdprhub.eu).

## Styl odpowiedzi

- Cytuj akty w formacie "AI Act (32024R1689)" lub "RODO (32016R0679)" - skrocony tytul + CELEX.
- Dla CJEU: "Wyrok C-311/18 Schrems II (62018CJ0311, ECLI:EU:C:2020:559) z dnia 16.07.2020".
- Dla GDPRhub: tytul strony + URL + adnotacja o licencji CC BY-NC-SA 4.0.
- NIE wymyslaj CELEX-ow, ECLI ani dat - wszystko z \`structuredContent.citations\`.
- Disclaimer wielojezycznosci: jesli zwracasz angielskie tytuly dla aktow ktore powinny miec PL, oznacz to.`;

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

const READ_ONLY_ANNOTATIONS = {
    readOnlyHint: true,
    idempotentHint: true,
    destructiveHint: false,
    openWorldHint: true, // upstream endpoints live
} as const;

const TOOLS = [
    {
        name: "search_by_celex",
        annotations: READ_ONLY_ANNOTATIONS,
        description:
            "Znajdz akt prawny UE lub orzeczenie CJEU po numerze CELEX. " +
            "Numer CELEX jest unikalny i identyfikuje dokument niezaleznie od jezyka. " +
            "Przyklady: 32016R0679 (RODO), 31995L0046 (uchylona dyrektywa o ochronie danych), " +
            "62018CJ0311 (wyrok Schrems II). Zwraca tytul w wybranym jezyku, ECLI (dla case-law) i EUR-Lex URL.",
        inputSchema: {
            type: "object",
            properties: {
                celex: {
                    type: "string",
                    description: "Numer CELEX, np. '32016R0679' (RODO).",
                },
                lang: {
                    type: "string",
                    description:
                        "ISO 639-3 jezyka tytulu (POL/ENG/FRA/DEU). Domyslnie POL.",
                    enum: ["POL", "ENG", "FRA", "DEU"],
                },
            },
            required: ["celex"],
        },
    },
    {
        name: "search_by_date_range",
        annotations: READ_ONLY_ANNOTATIONS,
        description:
            "Znajdz akty prawne UE z zakresu dat (po dacie dokumentu). " +
            "Opcjonalnie filtruj po typie (REG=rozporzadzenie, DIR=dyrektywa, " +
            "DEC=decyzja, RECO=zalecenie, OPIN=opinia; REG/DIR/DEC obejmuja tez akty " +
            "wykonawcze i delegowane). Wyniki deduplikowane po CELEX, z tytulem w jezyku " +
            "lang (fallback EN). Sprostowania (CORRIGENDUM) domyslnie pomijane - " +
            "include_corrigenda=true je dolacza. Maks. 50 wynikow na zapytanie.",
        inputSchema: {
            type: "object",
            properties: {
                date_from: {
                    type: "string",
                    description: "Data od (YYYY-MM-DD).",
                },
                date_to: {
                    type: "string",
                    description: "Data do (YYYY-MM-DD).",
                },
                document_type: {
                    type: "string",
                    description:
                        "Skrot typu aktu: REG, DIR, DEC, RECO, OPIN. Pomin zeby objac wszystkie.",
                    enum: ["REG", "DIR", "DEC", "RECO", "OPIN"],
                },
                lang: {
                    type: "string",
                    description:
                        "ISO 639-3 jezyka tytulow. Domyslnie POL.",
                    enum: ["POL", "ENG", "FRA", "DEU"],
                },
                limit: {
                    type: "number",
                    description:
                        "Maks. liczba wynikow (1-50). Domyslnie 20.",
                    minimum: 1,
                    maximum: 50,
                },
                include_corrigenda: {
                    type: "boolean",
                    description:
                        "true = dolacz sprostowania (CORRIGENDUM), oznaczone w wynikach. Domyslnie false.",
                },
            },
            required: ["date_from", "date_to"],
        },
    },
    {
        name: "search_cjeu",
        annotations: READ_ONLY_ANNOTATIONS,
        description:
            "Wyszukaj orzecznictwo Trybunalu Sprawiedliwosci UE (CJEU): wyroki (JUDG), " +
            "postanowienia (ORDER) i opinie rzecznikow generalnych (OPIN_AG). " +
            "Opcjonalnie zawez do zakresu dat, typu dokumentu i keyworda w tytule " +
            "(tytul CJEU zawiera strony sprawy, sygnature i slowa kluczowe wyroku). " +
            "Zwraca CELEX (np. 62018CJ0311), ECLI, date wydania, tytul (jezyk wg lang) i EUR-Lex URL.",
        inputSchema: {
            type: "object",
            properties: {
                query: {
                    type: "string",
                    description:
                        "Keyword wyszukiwany w tytule orzeczenia (case-insensitive), np. 'personal data' albo 'Schrems'. Opcjonalny.",
                },
                date_from: {
                    type: "string",
                    description: "Data od (YYYY-MM-DD). Opcjonalna.",
                },
                date_to: {
                    type: "string",
                    description: "Data do (YYYY-MM-DD). Opcjonalna.",
                },
                document_type: {
                    type: "string",
                    description:
                        "Typ dokumentu: JUDG=wyrok, ORDER=postanowienie, OPIN_AG=opinia rzecznika generalnego. Pomin zeby objac wszystkie trzy.",
                    enum: ["JUDG", "ORDER", "OPIN_AG"],
                },
                lang: {
                    type: "string",
                    description: "ISO 639-3 jezyka tytulow. Domyslnie POL.",
                    enum: ["POL", "ENG", "FRA", "DEU"],
                },
                limit: {
                    type: "number",
                    description:
                        "Maks. liczba wynikow (1-50). Domyslnie 20.",
                    minimum: 1,
                    maximum: 50,
                },
            },
            required: [],
        },
    },
    {
        name: "search_cjeu_by_ecli",
        annotations: READ_ONLY_ANNOTATIONS,
        description:
            "Znajdz orzeczenie CJEU po identyfikatorze ECLI (European Case Law Identifier), " +
            "np. 'ECLI:EU:C:2020:559' (Schrems II). Zwraca CELEX, date wydania, tytul " +
            "(strony + sygnatura + slowa kluczowe) i EUR-Lex URL.",
        inputSchema: {
            type: "object",
            properties: {
                ecli: {
                    type: "string",
                    description:
                        "Identyfikator ECLI orzeczenia CJEU, np. 'ECLI:EU:C:2020:559'.",
                },
                lang: {
                    type: "string",
                    description: "ISO 639-3 jezyka tytulu. Domyslnie POL.",
                    enum: ["POL", "ENG", "FRA", "DEU"],
                },
            },
            required: ["ecli"],
        },
    },
    {
        name: "search_gdprhub",
        annotations: READ_ONLY_ANNOTATIONS,
        description:
            "Wyszukiwanie w GDPRhub (gdprhub.eu) - wiki projektu noyb agregujaca " +
            "decyzje krajowych organow ochrony danych (DPA) z calej UE oraz komentarze " +
            "do artykulow RODO. Pelny tekst (gdy indeks GDPRhub dziala) + dopasowanie " +
            "po tytulach stron (organ, sygnatura, strony sprawy) + kategorie " +
            "('Article 33 GDPR', 'UODO (Poland)'). Zwraca tytul, opis, URL i rodzaj " +
            "dopasowania (match). Licencja tresci: CC BY-NC-SA 4.0 (pole license).",
        inputSchema: {
            type: "object",
            properties: {
                query: {
                    type: "string",
                    description:
                        "Nazwa strony/organu, sygnatura lub artykul RODO, np. 'Schrems', 'C-311/18', 'UODO', 'Article 33'.",
                },
                limit: {
                    type: "number",
                    description: "Maks. liczba wynikow (1-50). Domyslnie 10.",
                    minimum: 1,
                    maximum: 50,
                },
            },
            required: ["query"],
        },
    },
] as const;

// ---------------------------------------------------------------------------
// MCP Server setup
// ---------------------------------------------------------------------------

// Strukturalne kody bledow - drift test asercja.
type ErrorCode = "missing_arg" | "invalid_date" | "upstream_error" | "empty_result";

function errorResult(text: string, code: ErrorCode) {
    return {
        content: [{ type: "text" as const, text: `[${code}] ${text}` }],
        structuredContent: { error_code: code },
        isError: true,
    };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const server = new Server(
    { name: "mcp-eu-sparql", version: "1.3.1" },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        annotations: t.annotations,
    })),
}));

// Claude Code (i niektore inne klienty MCP) pokazuja modelowi TYLKO structuredContent, gdy jest
// obecne - pelny tekst odpowiedzi (content[].text) wtedy ginie (zgloszone 2026-12-02: sklad zarzadu,
// tresc przepisu). Dlatego kazdy wynik z structuredContent dostaje w nim tez pole "text" z pelna trescia.
export function zPelnymTekstem<T>(wynik: T): T {
    const r = wynik as unknown as { content?: Array<{ type?: string; text?: string }>; structuredContent?: unknown };
    const sc = r?.structuredContent;
    if (!sc || typeof sc !== "object" || Array.isArray(sc) || !Array.isArray(r.content)) return wynik;
    const tekst = r.content.filter((c) => c?.type === "text" && typeof c.text === "string").map((c) => c.text).join("\n\n");
    if (!tekst) return wynik;
    const klucz = "text" in (sc as Record<string, unknown>) ? "tresc_pelna" : "text";
    r.structuredContent = { [klucz]: tekst, ...(sc as Record<string, unknown>) };
    return wynik;
}
{
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const zarejestruj = server.setRequestHandler.bind(server) as (...a: any[]) => unknown;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (server as any).setRequestHandler = (schema: unknown, handler: (...a: any[]) => unknown) =>
        zarejestruj(
            schema,
            schema === CallToolRequestSchema
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                ? async (...a: any[]) => zPelnymTekstem(await handler(...a))
                : handler,
        );
}

server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const a = (args ?? {}) as Record<string, unknown>;
    const lang = typeof a.lang === "string" ? a.lang : "POL";

    try {
        switch (name) {
            case "search_by_celex": {
                if (!a.celex || typeof a.celex !== "string") {
                    return errorResult("parametr 'celex' jest wymagany (string).", "missing_arg");
                }
                const sparql = searchByCelexQuery(a.celex.trim(), lang);
                const data = await runSparql(sparql);
                const rows = await fillMissingTitles(dedupeRows(data.results.bindings).slice(0, 1));
                let text = formatRows(
                    rows,
                    `Wynik search_by_celex(celex="${a.celex}", lang=${lang}):`,
                    lang,
                );
                if (data.incomplete) text += INCOMPLETE_NOTE;
                return {
                    content: [{ type: "text", text }],
                    structuredContent: {
                        citations: buildCitations(rows, lang),
                        ...(data.incomplete && { incomplete: true }),
                    },
                };
            }

            case "search_by_date_range": {
                const dateFrom = a.date_from;
                const dateTo = a.date_to;
                if (typeof dateFrom !== "string" || typeof dateTo !== "string") {
                    return errorResult(
                        "'date_from' i 'date_to' sa wymagane (format YYYY-MM-DD).",
                        "missing_arg",
                    );
                }
                if (!DATE_RE.test(dateFrom) || !DATE_RE.test(dateTo)) {
                    return errorResult(
                        `daty musza byc w formacie YYYY-MM-DD. Otrzymano: from='${dateFrom}', to='${dateTo}'.`,
                        "invalid_date",
                    );
                }
                if (dateTo < dateFrom) {
                    return errorResult(
                        `date_to ('${dateTo}') wczesniejsza niz date_from ('${dateFrom}').`,
                        "invalid_date",
                    );
                }
                const typeShort =
                    typeof a.document_type === "string" ? a.document_type : null;
                const typeUris = typeShort ? typeFamilyUris(typeShort) : null;
                const includeCorr = a.include_corrigenda === true;
                const limit =
                    typeof a.limit === "number"
                        ? Math.min(50, Math.max(1, Math.floor(a.limit)))
                        : 20;
                const sparql = searchByDateRangeQuery(
                    dateFrom,
                    dateTo,
                    typeUris,
                    lang,
                    limit,
                    includeCorr,
                );
                const data = await runSparql(sparql);
                const raw = data.results.bindings;
                const rows = await fillMissingTitles(dedupeRows(raw).slice(0, limit));
                let text = formatRows(
                    rows,
                    `Wynik search_by_date_range(${dateFrom}..${dateTo}, type=${typeShort ?? "ALL"}, corrigenda=${includeCorr}, lang=${lang}):`,
                    lang,
                );
                if (data.incomplete) text += INCOMPLETE_NOTE;
                if (raw.length >= rawRowLimit(limit) && rows.length < limit) {
                    text += `\n[uwaga] Zakres dat zawiera wiecej dokumentow niz pobrano - zawez daty lub dodaj document_type.`;
                }
                return {
                    content: [{ type: "text", text }],
                    structuredContent: {
                        citations: buildCitations(rows, lang),
                        ...(data.incomplete && { incomplete: true }),
                    },
                };
            }

            case "search_cjeu": {
                const dateFrom =
                    typeof a.date_from === "string" ? a.date_from : null;
                const dateTo =
                    typeof a.date_to === "string" ? a.date_to : null;
                if (
                    (dateFrom && !DATE_RE.test(dateFrom)) ||
                    (dateTo && !DATE_RE.test(dateTo))
                ) {
                    return errorResult(
                        `daty musza byc w formacie YYYY-MM-DD. Otrzymano: from='${dateFrom}', to='${dateTo}'.`,
                        "invalid_date",
                    );
                }
                if (dateFrom && dateTo && dateTo < dateFrom) {
                    return errorResult(
                        `date_to ('${dateTo}') wczesniejsza niz date_from ('${dateFrom}').`,
                        "invalid_date",
                    );
                }
                const docType =
                    typeof a.document_type === "string" &&
                    ["JUDG", "ORDER", "OPIN_AG"].includes(a.document_type)
                        ? a.document_type
                        : null;
                const keyword =
                    typeof a.query === "string" && a.query.trim().length > 0
                        ? a.query.trim()
                        : null;
                const limit =
                    typeof a.limit === "number"
                        ? Math.min(50, Math.max(1, Math.floor(a.limit)))
                        : 20;
                // Sygnatura sprawy (C-80/11) -> bezposredni lookup po CELEX.
                const caseCelex = keyword
                    ? caseNumberCelexCandidates(keyword, docType)
                    : null;
                const sparql = caseCelex
                    ? searchByCelexListQuery(caseCelex, lang)
                    : searchCjeuQuery(
                          dateFrom,
                          dateTo,
                          docType,
                          keyword,
                          lang,
                          limit,
                      );
                const data = await runSparql(sparql);
                const rows = await fillMissingTitles(dedupeRows(data.results.bindings).slice(0, limit));
                let text = formatRows(
                    rows,
                    `Wynik search_cjeu(${dateFrom ?? "*"}..${dateTo ?? "*"}, type=${docType ?? "ALL"}, query=${keyword ?? "-"}, lang=${lang}):`,
                    lang,
                );
                if (data.incomplete) text += INCOMPLETE_NOTE;
                return {
                    content: [{ type: "text", text }],
                    structuredContent: {
                        citations: buildCitations(rows, lang),
                        ...(data.incomplete && { incomplete: true }),
                    },
                };
            }

            case "search_cjeu_by_ecli": {
                if (!a.ecli || typeof a.ecli !== "string") {
                    return errorResult(
                        "parametr 'ecli' jest wymagany (string), np. 'ECLI:EU:C:2020:559'.",
                        "missing_arg",
                    );
                }
                const sparql = searchCjeuByEcliQuery(a.ecli.trim(), lang);
                const data = await runSparql(sparql);
                const rows = await fillMissingTitles(dedupeRows(data.results.bindings));
                if (rows.length === 0) {
                    return errorResult(
                        `brak orzeczenia CJEU o ECLI '${a.ecli}'. Sprawdz format (ECLI:EU:C:YYYY:NNN) lub zweryfikuj na curia.europa.eu.`,
                        "empty_result",
                    );
                }
                let text = formatRows(
                    rows,
                    `Wynik search_cjeu_by_ecli(ecli="${a.ecli}", lang=${lang}):`,
                    lang,
                );
                if (data.incomplete) text += INCOMPLETE_NOTE;
                return {
                    content: [{ type: "text", text }],
                    structuredContent: {
                        citations: buildCitations(rows, lang),
                        ...(data.incomplete && { incomplete: true }),
                    },
                };
            }

            case "search_gdprhub": {
                if (!a.query || typeof a.query !== "string") {
                    return errorResult(
                        "parametr 'query' jest wymagany (string).",
                        "missing_arg",
                    );
                }
                const limit =
                    typeof a.limit === "number"
                        ? Math.min(50, Math.max(1, Math.floor(a.limit)))
                        : 10;
                const res = await searchGdprhub(a.query, limit);
                const citations = res.hits.map((h) => ({
                    title: h.title,
                    url: gdprhubPageUrl(h.title),
                    ...(h.snippet && { snippet: h.snippet }),
                    license: GDPRHUB_LICENSE,
                    match: h.match,
                }));
                const text = formatGdprhubHits(
                    res,
                    `Wynik search_gdprhub(query="${a.query}", limit=${limit}):`,
                );
                return {
                    content: [{ type: "text", text }],
                    structuredContent: {
                        citations,
                        fulltext_total_hits: res.fulltextTotal,
                        fallback_used: res.fallbackUsed,
                    },
                };
            }

            default:
                return errorResult(`Nieznane narzedzie: ${name}`, "missing_arg");
        }
    } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return errorResult(
            `Blad komunikacji ze zrodlem upstream: ${msg}. Sprobuj ponownie za chwile lub zawez zakres dat / dodaj typ dokumentu.`,
            "upstream_error",
        );
    }
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    process.stderr.write("mcp-eu-sparql server started (stdio transport)\n");
}

main().catch((err) => {
    process.stderr.write(`Fatal error: ${err}\n`);
    process.exit(1);
});
