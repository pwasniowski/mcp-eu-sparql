"use strict";
// Parsowanie odpowiedzi + budowanie citations i tekstu dla czlowieka.
// Czyste funkcje (bez I/O) - testowane offline w test/offline.mjs.
Object.defineProperty(exports, "__esModule", { value: true });
exports.GDPRHUB_LICENSE = void 0;
exports.eurLexUrl = eurLexUrl;
exports.shortTypeFromUri = shortTypeFromUri;
exports.dedupeRows = dedupeRows;
exports.applyAnyLanguageTitles = applyAnyLanguageTitles;
exports.isCorrigendum = isCorrigendum;
exports.primaryType = primaryType;
exports.typeLabel = typeLabel;
exports.buildCitations = buildCitations;
exports.formatRows = formatRows;
exports.gdprhubPageUrl = gdprhubPageUrl;
exports.stripHtml = stripHtml;
exports.buildGdprhubCitations = buildGdprhubCitations;
exports.formatGdprhubRows = formatGdprhubRows;
exports.formatGdprhubHits = formatGdprhubHits;
function eurLexUrl(celex, lang = "PL") {
    return `https://eur-lex.europa.eu/legal-content/${lang}/TXT/?uri=CELEX:${encodeURIComponent(celex)}`;
}
function shortTypeFromUri(uri) {
    // URI: http://publications.europa.eu/resource/authority/resource-type/REG
    const m = uri.match(/\/resource-type\/([A-Z_]+)$/);
    return m ? m[1] : uri;
}
// Kolejnosc wyswietlania typow: konkretny typ aktu przed ogolnym.
function sortTypes(types) {
    const rank = (t) => (t === "CORRIGENDUM" ? 0 : /_/.test(t) ? 1 : 2);
    return [...types].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}
function dedupeRows(rows) {
    const byKey = new Map();
    const order = [];
    for (const row of rows) {
        const celex = row.celex?.value;
        const key = celex ?? row.work?.value ?? JSON.stringify(row);
        let m = byKey.get(key);
        if (!m) {
            m = { key, types: [] };
            if (celex)
                m.celex = celex;
            byKey.set(key, m);
            order.push(key);
        }
        const typeUri = row.type?.value;
        if (typeUri) {
            const t = shortTypeFromUri(typeUri);
            if (!m.types.includes(t))
                m.types.push(t);
        }
        if (!m.ecli && row.ecli?.value)
            m.ecli = row.ecli.value;
        if (row.date?.value && (!m.date || row.date.value > m.date))
            m.date = row.date.value;
        if (!m.title && row.title?.value)
            m.title = row.title.value;
        if (!m._titleEn && row.titleEn?.value)
            m._titleEn = row.titleEn.value;
    }
    return order.map((k) => {
        const { _titleEn, ...m } = byKey.get(k);
        if (m.title)
            m.titleLang = "requested";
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
function applyAnyLanguageTitles(rows, bindings) {
    const pref = ["ENG", "FRA", "DEU"];
    const best = new Map();
    for (const b of bindings) {
        const c = b.celex?.value;
        const t = b.title?.value;
        const l = b.langId?.value ?? "?";
        if (!c || !t)
            continue;
        const r = pref.includes(l) ? pref.indexOf(l) : pref.length;
        const cur = best.get(c);
        if (!cur || r < cur.rank)
            best.set(c, { lang: l, title: t, rank: r });
    }
    for (const m of rows) {
        if (m.title || !m.celex)
            continue;
        const b = best.get(m.celex);
        if (b) {
            m.title = b.title;
            m.titleLang = b.lang;
        }
    }
    return rows;
}
function isCorrigendum(m) {
    return m.types.includes("CORRIGENDUM") || /R\(\d+\)$/.test(m.celex ?? "");
}
// Glowny typ do citations: dla sprostowania zawsze CORRIGENDUM (nie REG/DIR).
function primaryType(m) {
    if (isCorrigendum(m))
        return "CORRIGENDUM";
    return m.types[0];
}
function typeLabel(m) {
    if (m.types.length === 0)
        return "?";
    if (isCorrigendum(m)) {
        const of = m.types.filter((t) => t !== "CORRIGENDUM");
        return `CORRIGENDUM (sprostowanie${of.length ? ` do aktu typu ${of.join("/")}` : ""})`;
    }
    return m.types.join(" + ");
}
function eurLexLang(lang) {
    return lang === "POL" ? "PL" : lang === "FRA" ? "FR" : lang === "DEU" ? "DE" : "EN";
}
// Przyjmuje surowe wiersze SPARQL albo juz scalone (MergedRow) - surowe sa
// deduplikowane tutaj, wiec stary kontrakt (bindings z fixture'ow) dziala dalej.
function asMerged(rows) {
    if (rows.length === 0)
        return [];
    return "types" in rows[0] && Array.isArray(rows[0].types)
        ? rows
        : dedupeRows(rows);
}
function buildCitations(rows, lang) {
    const out = [];
    for (const m of asMerged(rows)) {
        const celex = m.celex;
        if (!celex)
            continue;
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
function formatRows(rows, header, lang = "POL") {
    const merged = asMerged(rows);
    if (merged.length === 0) {
        return (header +
            "\n\nBrak wynikow. Sprobuj szerszego zakresu dat lub innego CELEX-a.");
    }
    const lines = [header, ""];
    for (const m of merged) {
        const celex = m.celex ?? "brak_celex";
        lines.push(`CELEX: ${celex}`);
        lines.push(`  Data : ${m.date ?? "?"} | Typ: ${typeLabel(m)}`);
        if (m.ecli)
            lines.push(`  ECLI : ${m.ecli}`);
        if (m.title) {
            const fb = m.titleLang && m.titleLang !== "requested" && m.titleLang !== lang
                ? ` [${m.titleLang} - brak tytulu w ${lang}]`
                : "";
            lines.push(`  Tytul: ${m.title}${fb}`);
        }
        else {
            lines.push(`  Tytul: (brak tytulu w ${lang} i ENG w Cellar)`);
        }
        if (m.celex)
            lines.push(`  URL  : ${eurLexUrl(celex, eurLexLang(lang))}`);
        lines.push("");
    }
    return lines.join("\n");
}
// ---------------------------------------------------------------------------
// GDPRhub (MediaWiki API) - agregator decyzji krajowych organow ochrony danych.
// Tresc na licencji CC BY-NC-SA 4.0 - kazda citation niesie pole license.
// ---------------------------------------------------------------------------
exports.GDPRHUB_LICENSE = "CC BY-NC-SA 4.0";
function gdprhubPageUrl(title) {
    return `https://gdprhub.eu/index.php?title=${encodeURIComponent(title.replace(/ /g, "_"))}`;
}
function stripHtml(s) {
    return s.replace(/<[^>]*>/g, "");
}
function buildGdprhubCitations(data) {
    const results = data.query?.search ?? [];
    const totalHits = data.query?.searchinfo?.totalhits ?? results.length;
    const citations = results.map((r) => ({
        title: r.title,
        url: gdprhubPageUrl(r.title),
        snippet: stripHtml(r.snippet),
        license: exports.GDPRHUB_LICENSE,
    }));
    return { citations, totalHits };
}
function formatGdprhubRows(data, header) {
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
        lines.push(`  Licencja tresci: ${exports.GDPRHUB_LICENSE}`);
        lines.push("");
    }
    return lines.join("\n");
}
const MATCH_LABEL = {
    fulltext: "pelny tekst",
    title: "tytul strony",
    title_partial: "tytul (czesciowe dopasowanie)",
    category: "kategoria",
};
function formatGdprhubHits(res, header) {
    const lines = [header];
    if (res.fallbackUsed && res.fulltextTotal === 0) {
        lines.push("[uwaga] Indeks pelnotekstowy GDPRhub zwrocil 0 trafien (indeks serwisu jest " +
            "obecnie niekompletny). Ponizej wyniki z dopasowania po tytulach stron i " +
            "kategoriach - tresc decyzji NIE byla przeszukiwana.");
    }
    else {
        lines.push(`Trafien pelnotekstowych lacznie: ${res.fulltextTotal}`);
    }
    if (res.hits.length === 0) {
        lines.push("", "Brak wynikow. Szukaj nazwa strony/organu, sygnatura sprawy (np. 'C-311/18') " +
            "albo artykulem ('Article 33').");
        return lines.join("\n");
    }
    lines.push("");
    for (const h of res.hits) {
        lines.push(`Tytul  : ${h.title}`);
        lines.push(`  Dopasowanie: ${MATCH_LABEL[h.match] ?? h.match}${h.category ? ` (${h.category})` : ""}`);
        if (h.snippet)
            lines.push(`  Opis   : ${stripHtml(h.snippet)}`);
        lines.push(`  URL    : ${gdprhubPageUrl(h.title)}`);
        lines.push(`  Licencja tresci: ${exports.GDPRHUB_LICENSE}`);
        lines.push("");
    }
    return lines.join("\n");
}
//# sourceMappingURL=format.js.map