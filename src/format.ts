// Parsowanie odpowiedzi + budowanie citations i tekstu dla czlowieka.
// Czyste funkcje (bez I/O) - testowane offline w test/offline.mjs.

export interface SparqlBinding {
    [key: string]: { type: string; value: string } | undefined;
}

export interface SparqlResponse {
    head: { vars: string[] };
    results: { bindings: SparqlBinding[] };
    incomplete?: boolean; // HTTP 206 / anytime query - ustawiane lokalnie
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

export function eurLexUrl(celex: string, lang: string = "PL"): string {
    return `https://eur-lex.europa.eu/legal-content/${lang}/TXT/?uri=CELEX:${encodeURIComponent(celex)}`;
}

export function shortTypeFromUri(uri: string): string {
    // URI: http://publications.europa.eu/resource/authority/resource-type/REG
    const m = uri.match(/\/resource-type\/([A-Z_]+)$/);
    return m ? m[1] : uri;
}

// ---------------------------------------------------------------------------
// Deduplikacja wierszy Cellar
//
// SPARQL zwraca wiersz na kazda kombinacje (typ x tytul x ...). Sprostowanie
// ma w Cellar typy np. REG + CORRIGENDUM -> dwa wiersze; jeden CELEX bywa tez
// przypiety do kilku works (np. 62011CJ0080: work z kompletem jezykow + work
// tylko z HUN) i LIMIT 1 trafial w ten bez tytulu. Scalamy po CELEX (albo po
// work, gdy CELEX brak): typy -> lista, tytul -> pierwszy niepusty w jezyku
// zadanym, potem angielski (fallback oznaczany).
// ---------------------------------------------------------------------------

export interface MergedRow {
    key: string;
    celex?: string;
    ecli?: string;
    date?: string;
    types: string[];
    title?: string;
    titleLang?: string; // "requested" | "ENG" | kod jezyka z drugiego przebiegu
}

// Kolejnosc wyswietlania typow: konkretny typ aktu przed ogolnym.
function sortTypes(types: string[]): string[] {
    const rank = (t: string) => (t === "CORRIGENDUM" ? 0 : /_/.test(t) ? 1 : 2);
    return [...types].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

export function dedupeRows(rows: SparqlBinding[]): MergedRow[] {
    const byKey = new Map<string, MergedRow & { _titleEn?: string }>();
    const order: string[] = [];
    for (const row of rows) {
        const celex = row.celex?.value;
        const key = celex ?? row.work?.value ?? JSON.stringify(row);
        let m = byKey.get(key);
        if (!m) {
            m = { key, types: [] };
            if (celex) m.celex = celex;
            byKey.set(key, m);
            order.push(key);
        }
        const typeUri = row.type?.value;
        if (typeUri) {
            const t = shortTypeFromUri(typeUri);
            if (!m.types.includes(t)) m.types.push(t);
        }
        if (!m.ecli && row.ecli?.value) m.ecli = row.ecli.value;
        if (row.date?.value && (!m.date || row.date.value > m.date)) m.date = row.date.value;
        if (!m.title && row.title?.value) m.title = row.title.value;
        if (!m._titleEn && row.titleEn?.value) m._titleEn = row.titleEn.value;
    }
    return order.map((k) => {
        const { _titleEn, ...m } = byKey.get(k)!;
        if (m.title) m.titleLang = "requested";
        else if (_titleEn) {
            m.title = _titleEn;
            m.titleLang = "ENG";
        }
        m.types = sortTypes(m.types);
        return m;
    });
}

// Uzupelnia brakujace tytuly wynikami anyLanguageTitlesQuery (preferencja: ENG,
// FRA, DEU, potem cokolwiek). Mutuje i zwraca te same obiekty.
export function applyAnyLanguageTitles(
    rows: MergedRow[],
    bindings: SparqlBinding[],
): MergedRow[] {
    const pref = ["ENG", "FRA", "DEU"];
    const best = new Map<string, { lang: string; title: string; rank: number }>();
    for (const b of bindings) {
        const c = b.celex?.value;
        const t = b.title?.value;
        const l = b.langId?.value ?? "?";
        if (!c || !t) continue;
        const r = pref.includes(l) ? pref.indexOf(l) : pref.length;
        const cur = best.get(c);
        if (!cur || r < cur.rank) best.set(c, { lang: l, title: t, rank: r });
    }
    for (const m of rows) {
        if (m.title || !m.celex) continue;
        const b = best.get(m.celex);
        if (b) {
            m.title = b.title;
            m.titleLang = b.lang;
        }
    }
    return rows;
}

export function isCorrigendum(m: MergedRow): boolean {
    return m.types.includes("CORRIGENDUM") || /R\(\d+\)$/.test(m.celex ?? "");
}

// Glowny typ do citations: dla sprostowania zawsze CORRIGENDUM (nie REG/DIR).
export function primaryType(m: MergedRow): string | undefined {
    if (isCorrigendum(m)) return "CORRIGENDUM";
    return m.types[0];
}

export function typeLabel(m: MergedRow): string {
    if (m.types.length === 0) return "?";
    if (isCorrigendum(m)) {
        const of = m.types.filter((t) => t !== "CORRIGENDUM");
        return `CORRIGENDUM (sprostowanie${of.length ? ` do aktu typu ${of.join("/")}` : ""})`;
    }
    return m.types.join(" + ");
}

function eurLexLang(lang: string): string {
    return lang === "POL" ? "PL" : lang === "FRA" ? "FR" : lang === "DEU" ? "DE" : "EN";
}

// Przyjmuje surowe wiersze SPARQL albo juz scalone (MergedRow) - surowe sa
// deduplikowane tutaj, wiec stary kontrakt (bindings z fixture'ow) dziala dalej.
function asMerged(rows: SparqlBinding[] | MergedRow[]): MergedRow[] {
    if (rows.length === 0) return [];
    return "types" in (rows[0] as object) && Array.isArray((rows[0] as MergedRow).types)
        ? (rows as MergedRow[])
        : dedupeRows(rows as SparqlBinding[]);
}

export function buildCitations(
    rows: SparqlBinding[] | MergedRow[],
    lang: string,
): EuCitation[] {
    const out: EuCitation[] = [];
    for (const m of asMerged(rows)) {
        const celex = m.celex;
        if (!celex) continue;
        const docType = primaryType(m);
        out.push({
            title: m.title ?? celex,
            url: eurLexUrl(celex, eurLexLang(lang)),
            ...(m.date && { publication_date: m.date }),
            celex,
            ...(m.ecli && { ecli: m.ecli }),
            ...(docType && { document_type: docType }),
            ...(m.titleLang &&
                m.titleLang !== "requested" &&
                m.titleLang !== lang && { title_language: m.titleLang }),
        });
    }
    return out;
}

export function formatRows(
    rows: SparqlBinding[] | MergedRow[],
    header: string,
    lang: string = "POL",
): string {
    const merged = asMerged(rows);
    if (merged.length === 0) {
        return (
            header +
            "\n\nBrak wynikow. Sprobuj szerszego zakresu dat lub innego CELEX-a."
        );
    }
    const lines = [header, ""];
    for (const m of merged) {
        const celex = m.celex ?? "brak_celex";
        lines.push(`CELEX: ${celex}`);
        lines.push(`  Data : ${m.date ?? "?"} | Typ: ${typeLabel(m)}`);
        if (m.ecli) lines.push(`  ECLI : ${m.ecli}`);
        if (m.title) {
            const fb =
                m.titleLang && m.titleLang !== "requested" && m.titleLang !== lang
                    ? ` [${m.titleLang} - brak tytulu w ${lang}]`
                    : "";
            lines.push(`  Tytul: ${m.title}${fb}`);
        } else {
            lines.push(`  Tytul: (brak tytulu w ${lang} i ENG w Cellar)`);
        }
        if (m.celex) lines.push(`  URL  : ${eurLexUrl(celex, eurLexLang(lang))}`);
        lines.push("");
    }
    return lines.join("\n");
}

// ---------------------------------------------------------------------------
// GDPRhub (MediaWiki API) - agregator decyzji krajowych organow ochrony danych.
// Tresc na licencji CC BY-NC-SA 4.0 - kazda citation niesie pole license.
// ---------------------------------------------------------------------------

export const GDPRHUB_LICENSE = "CC BY-NC-SA 4.0";

export interface GdprhubSearchResult {
    ns: number;
    title: string;
    pageid: number;
    snippet: string;
    timestamp?: string;
}

export interface GdprhubSearchResponse {
    query?: {
        searchinfo?: { totalhits?: number };
        search?: GdprhubSearchResult[];
    };
}

export function gdprhubPageUrl(title: string): string {
    return `https://gdprhub.eu/index.php?title=${encodeURIComponent(title.replace(/ /g, "_"))}`;
}

export function stripHtml(s: string): string {
    return s.replace(/<[^>]*>/g, "");
}

export function buildGdprhubCitations(
    data: GdprhubSearchResponse,
): { citations: EuCitation[]; totalHits: number } {
    const results = data.query?.search ?? [];
    const totalHits = data.query?.searchinfo?.totalhits ?? results.length;
    const citations: EuCitation[] = results.map((r) => ({
        title: r.title,
        url: gdprhubPageUrl(r.title),
        snippet: stripHtml(r.snippet),
        license: GDPRHUB_LICENSE,
    }));
    return { citations, totalHits };
}

export function formatGdprhubRows(
    data: GdprhubSearchResponse,
    header: string,
): string {
    const results = data.query?.search ?? [];
    if (results.length === 0) {
        return header + "\n\nBrak wynikow. Sprobuj innego zapytania.";
    }
    const totalHits = data.query?.searchinfo?.totalhits;
    const lines = [header];
    if (typeof totalHits === "number") {
        lines.push(`Trafien lacznie: ${totalHits}`);
    }
    lines.push("");
    for (const r of results) {
        lines.push(`Tytul  : ${r.title}`);
        lines.push(`  Snippet: ${stripHtml(r.snippet)}`);
        lines.push(`  URL    : ${gdprhubPageUrl(r.title)}`);
        lines.push(`  Licencja tresci: ${GDPRHUB_LICENSE}`);
        lines.push("");
    }
    return lines.join("\n");
}

// Wynik searchGdprhub (pelny tekst + fallback tytuly/kategorie) -> tekst.
// Typ strukturalny zamiast importu z gdprhub.ts, zeby format.ts zostal bez I/O.
export interface GdprhubHitLike {
    title: string;
    snippet?: string;
    timestamp?: string;
    match: string;
    category?: string;
}

const MATCH_LABEL: Record<string, string> = {
    fulltext: "pelny tekst",
    title: "tytul strony",
    title_partial: "tytul (czesciowe dopasowanie)",
    category: "kategoria",
};

export function formatGdprhubHits(
    res: { hits: GdprhubHitLike[]; fulltextTotal: number; fallbackUsed: boolean },
    header: string,
): string {
    const lines = [header];
    if (res.fallbackUsed && res.fulltextTotal === 0) {
        lines.push(
            "[uwaga] Indeks pelnotekstowy GDPRhub zwrocil 0 trafien (indeks serwisu jest " +
                "obecnie niekompletny). Ponizej wyniki z dopasowania po tytulach stron i " +
                "kategoriach - tresc decyzji NIE byla przeszukiwana.",
        );
    } else {
        lines.push(`Trafien pelnotekstowych lacznie: ${res.fulltextTotal}`);
    }
    if (res.hits.length === 0) {
        lines.push(
            "",
            "Brak wynikow. Szukaj nazwa strony/organu, sygnatura sprawy (np. 'C-311/18') " +
                "albo artykulem ('Article 33').",
        );
        return lines.join("\n");
    }
    lines.push("");
    for (const h of res.hits) {
        lines.push(`Tytul  : ${h.title}`);
        lines.push(
            `  Dopasowanie: ${MATCH_LABEL[h.match] ?? h.match}${h.category ? ` (${h.category})` : ""}`,
        );
        if (h.snippet) lines.push(`  Opis   : ${stripHtml(h.snippet)}`);
        lines.push(`  URL    : ${gdprhubPageUrl(h.title)}`);
        lines.push(`  Licencja tresci: ${GDPRHUB_LICENSE}`);
        lines.push("");
    }
    return lines.join("\n");
}
