// GDPRhub (gdprhub.eu, MediaWiki 1.43) - wyszukiwanie odporne na zepsuty indeks.
//
// DIAGNOZA (2026-12-01): API MediaWiki odpowiada (200, poprawny JSON), ale
// indeks pelnotekstowy wiki jest praktycznie pusty: list=search dla "Schrems"
// zwraca totalhits=0, dla "data" - 1 trafienie na ~5300 artykulow (rowniez
// srwhat=title). To problem po stronie GDPRhub (nieprzebudowany searchindex po
// aktualizacji MW), nie zly URL: https://gdprhub.eu/ odpowiada 301 na
// /index.php/Welcome_to_GDPRhub, a /api.php dziala bez przekierowania.
//
// Strategia (od najlepszego zrodla):
//   1. list=search (pelny tekst)   - gdy indeks kiedys wroci, dziala jak dawniej
//   2. dopasowanie po TYTULACH     - lista tytulow artykulow (list=allpages,
//                                    ~11 zadan, cache w pamieci procesu 6 h);
//                                    tytuly GDPRhub niosa organ, sygnature
//                                    i strony ("CJEU - C-311/18 - Schrems II")
//   3. KATEGORIE                    - "Article 33 GDPR" / "UODO (Poland)":
//                                    list=categorymembers, najnowsze najpierw
// Snippet dla 2/3: pageprops.description (rozszerzenie Description2).

export const GDPRHUB_API = "https://gdprhub.eu/api.php";
export const GDPRHUB_UA =
    "mcp-eu-sparql (https://github.com/pwasniowski/mcp-eu-sparql)";

export type GdprhubMatch = "fulltext" | "title" | "title_partial" | "category";

export interface GdprhubHit {
    title: string;
    pageid?: number;
    snippet?: string;
    timestamp?: string;
    match: GdprhubMatch;
    category?: string;
}

// ---------------------------------------------------------------------------
// Czyste funkcje (testowane offline)
// ---------------------------------------------------------------------------

export function normalize(s: string): string {
    return s
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .replace(/ł/g, "l")
        .replace(/Ł/g, "L")
        .toLowerCase();
}

const STOP = new Set([
    "the", "of", "and", "or", "in", "on", "for", "a", "an", "to", "by", "with",
    "v", "vs", "case", "decision", "decisions", "gdpr", "rodo", "dpa",
    "w", "i", "z", "na", "do", "o", "oraz", "decyzja", "decyzje",
]);

export function queryTokens(query: string): string[] {
    const toks = normalize(query)
        .split(/[^a-z0-9/().-]+/)
        .map((t) => t.replace(/^[().-]+|[().-]+$/g, ""))
        .filter((t) => t.length >= 2 && !STOP.has(t));
    return [...new Set(toks)];
}

// Ranking tytulow: najpierw tytuly zawierajace WSZYSTKIE tokeny (bonus za cala
// fraze, krotszy tytul wyzej); gdy takich brak - czesciowe (>=1 token), oznaczone.
export function matchTitles(
    titles: string[],
    query: string,
    limit: number,
): { title: string; partial: boolean }[] {
    const toks = queryTokens(query);
    if (toks.length === 0) return [];
    const phrase = normalize(query).trim();
    // Tokeny liczbowe tylko jako cale "slowa" ("33" nie moze trafic w "433555").
    const has = (n: string, k: string) =>
        /^\d+$/.test(k) ? new RegExp(`(^|[^0-9])${k}([^0-9]|$)`).test(n) : n.includes(k);
    const scored = titles.map((t) => {
        const n = normalize(t);
        const hits = toks.filter((k) => has(n, k)).length;
        return { title: t, hits, phrase: n.includes(phrase), len: t.length };
    });
    const cmp = (
        a: (typeof scored)[number],
        b: (typeof scored)[number],
    ) =>
        Number(b.phrase) - Number(a.phrase) || b.hits - a.hits || a.len - b.len ||
        a.title.localeCompare(b.title);
    const full = scored.filter((x) => x.hits === toks.length).sort(cmp);
    if (full.length > 0) {
        return full.slice(0, limit).map((x) => ({ title: x.title, partial: false }));
    }
    if (toks.length < 2) return [];
    return scored
        .filter((x) => x.hits >= 1)
        .sort(cmp)
        .slice(0, limit)
        .map((x) => ({ title: x.title, partial: true }));
}

// "Article 33", "art. 33", "artykuł 33", "Art 33(1)" -> "Article 33"
export function articleCategoryPrefix(query: string): string | null {
    const m = normalize(query).match(/\b(?:article|artykul|art)\.?\s*(\d{1,2})\b/);
    return m ? `Article ${m[1]}` : null;
}

// Tokeny wygladajace na skrot organu (UODO, CNIL, AEPD, Garante...) - kandydaci
// na kategorie "UODO (Poland)". Tylko oryginalnie pisane wielka litera.
export function authorityCandidates(query: string): string[] {
    return [
        ...new Set(
            (query.match(/\b[A-Z][A-Za-z/]{2,}\b/g) ?? []).filter(
                (t) => !/^(GDPR|RODO|Article|Art|The|Case|CJEU)$/i.test(t),
            ),
        ),
    ].slice(0, 2);
}

export function stripTags(s: string): string {
    return s
        .replace(/<[^>]*>/g, "")
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, "&")
        .replace(/&#0?39;/g, "'")
        .replace(/\s+/g, " ")
        .trim();
}

// ---------------------------------------------------------------------------
// Klient (I/O)
// ---------------------------------------------------------------------------

const HTTP_TIMEOUT_MS = 30000;

async function api(params: Record<string, string>): Promise<any> {
    const qs = new URLSearchParams({ format: "json", formatversion: "2", ...params });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
    try {
        const res = await fetch(`${GDPRHUB_API}?${qs.toString()}`, {
            headers: { Accept: "application/json", "User-Agent": GDPRHUB_UA },
            signal: controller.signal,
        });
        if (!res.ok) {
            throw new Error(`GDPRhub API returned HTTP ${res.status} ${res.statusText}`);
        }
        return await res.json();
    } finally {
        clearTimeout(timer);
    }
}

export async function fulltextSearch(
    query: string,
    limit: number,
): Promise<{ hits: GdprhubHit[]; totalHits: number }> {
    const j = await api({
        action: "query",
        list: "search",
        srsearch: query,
        srlimit: String(limit),
        srnamespace: "0",
    });
    const res: any[] = j?.query?.search ?? [];
    return {
        totalHits: j?.query?.searchinfo?.totalhits ?? res.length,
        hits: res.map((r) => ({
            title: r.title,
            pageid: r.pageid,
            snippet: r.snippet ? stripTags(r.snippet) : undefined,
            timestamp: r.timestamp,
            match: "fulltext" as const,
        })),
    };
}

const TITLE_TTL_MS = 6 * 3600 * 1000;
let titleCache: { at: number; titles: string[] } | null = null;
let titleInflight: Promise<string[]> | null = null;

export async function allTitles(): Promise<string[]> {
    if (titleCache && Date.now() - titleCache.at < TITLE_TTL_MS) return titleCache.titles;
    if (titleInflight) return titleInflight;
    titleInflight = (async () => {
        const out: string[] = [];
        let cont: string | undefined;
        for (let i = 0; i < 40; i++) {
            const j = await api({
                action: "query",
                list: "allpages",
                apnamespace: "0",
                apfilterredir: "nonredirects",
                aplimit: "500",
                ...(cont ? { apcontinue: cont } : {}),
            });
            for (const p of j?.query?.allpages ?? []) out.push(p.title);
            cont = j?.continue?.apcontinue;
            if (!cont) break;
        }
        titleCache = { at: Date.now(), titles: out };
        return out;
    })();
    try {
        return await titleInflight;
    } finally {
        titleInflight = null;
    }
}

async function categoriesWithPrefix(prefix: string, max = 20): Promise<string[]> {
    const j = await api({
        action: "query",
        list: "allcategories",
        acprefix: prefix,
        aclimit: String(max),
        acmin: "1",
    });
    return (j?.query?.allcategories ?? []).map((c: any) => c.category ?? c["*"]);
}

async function categoryMembers(cat: string, limit: number): Promise<string[]> {
    const j = await api({
        action: "query",
        list: "categorymembers",
        cmtitle: `Category:${cat}`,
        cmnamespace: "0",
        cmsort: "timestamp",
        cmdir: "desc",
        cmlimit: String(limit),
    });
    return (j?.query?.categorymembers ?? []).map((m: any) => m.title);
}

export async function categoryHits(query: string, limit: number): Promise<GdprhubHit[]> {
    const cats: string[] = [];
    const art = articleCategoryPrefix(query);
    if (art) {
        // "Article 33 GDPR" + "Article 33(1) GDPR"..., ale NIE "Article 330..."
        const re = new RegExp(`^${art}(\\(| GDPR)`);
        cats.push(...(await categoriesWithPrefix(art)).filter((c) => re.test(c)));
    }
    for (const tok of authorityCandidates(query)) {
        cats.push(...(await categoriesWithPrefix(tok, 5)).filter((c) => /\(/.test(c)));
    }
    const out: GdprhubHit[] = [];
    const seen = new Set<string>();
    for (const cat of cats.slice(0, 4)) {
        for (const t of await categoryMembers(cat, limit)) {
            if (seen.has(t)) continue;
            seen.add(t);
            out.push({ title: t, match: "category", category: cat });
        }
        if (out.length >= limit) break;
    }
    return out.slice(0, limit);
}

export async function fillDescriptions(hits: GdprhubHit[]): Promise<void> {
    // Snippety z list=search to czesto surowy wikitext szablonu ("|DPA_Abbrevation=...")
    // - opis strony (Description2) jest czytelniejszy, wiec pobieramy go dla wszystkich.
    const need = hits.map((h) => h.title);
    for (let i = 0; i < need.length; i += 50) {
        const j = await api({
            action: "query",
            prop: "pageprops|info",
            ppprop: "description",
            redirects: "1",
            titles: need.slice(i, i + 50).join("|"),
        });
        const byTitle = new Map<string, any>();
        for (const p of j?.query?.pages ?? []) byTitle.set(p.title, p);
        const redirects = new Map<string, string>(
            (j?.query?.redirects ?? []).map((r: any) => [r.from, r.to]),
        );
        const norm = new Map<string, string>(
            (j?.query?.normalized ?? []).map((r: any) => [r.from, r.to]),
        );
        for (const h of hits) {
            let t = norm.get(h.title) ?? h.title;
            t = redirects.get(t) ?? t;
            const p = byTitle.get(t);
            if (!p) continue;
            if (p.pageprops?.description) h.snippet = p.pageprops.description;
            if (!h.pageid && p.pageid) h.pageid = p.pageid;
            if (!h.timestamp && p.touched) h.timestamp = p.touched;
        }
    }
}

export interface GdprhubResult {
    hits: GdprhubHit[];
    fulltextTotal: number;
    fallbackUsed: boolean;
}

export async function searchGdprhub(query: string, limit: number): Promise<GdprhubResult> {
    const ft = await fulltextSearch(query, limit);
    const hits: GdprhubHit[] = [...ft.hits];
    const seen = new Set(hits.map((h) => h.title));
    const push = (h: GdprhubHit) => {
        if (hits.length >= limit || seen.has(h.title)) return;
        seen.add(h.title);
        hits.push(h);
    };
    let fallbackUsed = false;
    if (hits.length < limit) {
        fallbackUsed = true;
        const titles = await allTitles();
        // Komentarz do artykulu RODO ("Article 33 GDPR") - gdy pytanie o artykul.
        const art = articleCategoryPrefix(query);
        if (art && titles.includes(`${art} GDPR`)) push({ title: `${art} GDPR`, match: "title" });
        const matched = matchTitles(titles, query, limit);
        for (const m of matched.filter((x) => !x.partial)) push({ title: m.title, match: "title" });
        // Kategorie (decyzje do artykulu / organu) przed czesciowymi dopasowaniami.
        if (hits.length < limit) {
            for (const h of await categoryHits(query, limit)) push(h);
        }
        for (const m of matched.filter((x) => x.partial)) push({ title: m.title, match: "title_partial" });
    }
    if (hits.length > 0) await fillDescriptions(hits).catch(() => undefined);
    return { hits, fulltextTotal: ft.totalHits, fallbackUsed };
}
