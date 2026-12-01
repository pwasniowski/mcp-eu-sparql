#!/usr/bin/env node
// Offline testy na fixtures (zapisane odpowiedzi live z 2026-07-08) -
// query buildery + parsowanie citations. Zero sieci. Wymaga `npm run build`.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

import {
    anyLanguageTitlesQuery,
    caseNumberCelexCandidates,
    CJEU_TYPES,
    CORRIGENDUM_URI,
    freeTextExpression,
    RESOURCE_TYPES,
    searchByDateRangeQuery,
    typeFamilyUris,
    searchByCelexQuery,
    searchCjeuByEcliQuery,
    searchCjeuQuery,
} from "../dist/queries.js";
import {
    applyAnyLanguageTitles,
    buildCitations,
    dedupeRows,
    formatGdprhubHits,
    buildGdprhubCitations,
    formatGdprhubRows,
    formatRows,
    GDPRHUB_LICENSE,
    gdprhubPageUrl,
} from "../dist/format.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = (name) =>
    JSON.parse(readFileSync(join(__dirname, "fixtures", name), "utf-8"));

let passed = 0;
function test(name, fn) {
    fn();
    passed += 1;
    console.log(`ok - ${name}`);
}

// --- query buildery -------------------------------------------------------

test("ORDER type URI to .../ORDER, nie .../ORDER_CJ (cichy no-op fix)", () => {
    assert.equal(
        RESOURCE_TYPES.ORDER,
        "http://publications.europa.eu/resource/authority/resource-type/ORDER",
    );
    assert.ok(!Object.values(RESOURCE_TYPES).some((u) => u.endsWith("/ORDER_CJ")));
});

test("search_cjeu bez filtra obejmuje JUDG + ORDER + OPIN_AG", () => {
    const q = searchCjeuQuery(null, null, null, null, "POL", 20);
    for (const t of CJEU_TYPES) assert.ok(q.includes(`<${RESOURCE_TYPES[t]}>`));
});

test("search_cjeu z document_type zaweza do jednego typu", () => {
    const q = searchCjeuQuery(null, null, "OPIN_AG", null, "POL", 20);
    assert.ok(q.includes(`<${RESOURCE_TYPES.OPIN_AG}>`));
    assert.ok(!q.includes(`<${RESOURCE_TYPES.JUDG}>`));
    assert.ok(!q.includes(`<${RESOURCE_TYPES.ORDER}>`));
});

test("search_cjeu z keyword dodaje CONTAINS na tytule (lowercase)", () => {
    const q = searchCjeuQuery(null, null, "JUDG", "Personal Data", "ENG", 5);
    assert.ok(q.includes('CONTAINS(LCASE(STR(?title)), "personal data")'));
    assert.ok(!q.includes("OPTIONAL {\n    ?expr")); // tytul wymagany przy keyword
});

test("search_cjeu_by_ecli uzywa typowanego literalu xsd:string (indeks, nie skan)", () => {
    const q = searchCjeuByEcliQuery("ECLI:EU:C:2020:559", "POL");
    assert.ok(q.includes('VALUES ?ecli { "ECLI:EU:C:2020:559"^^xsd:string }'));
});

test("query buildery eskapuja cudzyslowy i backslashe", () => {
    const q = searchCjeuByEcliQuery('EC"LI\\x', "POL");
    assert.ok(q.includes('EC\\"LI\\\\x'));
    const q2 = searchByCelexQuery('3"2016', "POL");
    assert.ok(q2.includes('3\\"2016'));
});

test("search_by_celex pobiera opcjonalne ECLI", () => {
    const q = searchByCelexQuery("62018CJ0311", "ENG");
    assert.ok(q.includes("cdm:case-law_ecli ?ecli"));
});

// --- parsowanie Cellar (fixture: Schrems II po ECLI) -----------------------

test("buildCitations: Schrems II fixture -> CELEX + ECLI + data + typ", () => {
    const data = fixture("cellar_ecli_schrems2.json");
    const rows = data.results.bindings;
    assert.ok(rows.length >= 1);
    const cits = buildCitations(rows, "ENG");
    assert.ok(cits.length >= 1);
    const c = cits[0];
    assert.equal(c.celex, "62018CJ0311");
    assert.equal(c.ecli, "ECLI:EU:C:2020:559");
    assert.equal(c.publication_date, "2020-07-16");
    assert.equal(c.document_type, "JUDG");
    assert.ok(c.title.includes("Schrems"));
    assert.ok(c.url.includes("CELEX%3A62018CJ0311") || c.url.includes("CELEX:62018CJ0311"));
});

test("formatRows: ECLI widoczne w tekscie dla czlowieka", () => {
    const data = fixture("cellar_ecli_schrems2.json");
    const text = formatRows(data.results.bindings, "naglowek:");
    assert.ok(text.includes("ECLI : ECLI:EU:C:2020:559"));
    assert.ok(text.includes("CELEX: 62018CJ0311"));
});

// --- parsowanie GDPRhub (fixture: search Schrems) --------------------------

test("buildGdprhubCitations: title + url + snippet + licencja NC", () => {
    const data = fixture("gdprhub_search_schrems.json");
    const { citations, totalHits } = buildGdprhubCitations(data);
    assert.ok(citations.length >= 1);
    assert.ok(totalHits >= citations.length);
    for (const c of citations) {
        assert.equal(c.license, GDPRHUB_LICENSE);
        assert.ok(c.url.startsWith("https://gdprhub.eu/index.php?title="));
        assert.ok(!/<[^>]*>/.test(c.snippet ?? "")); // HTML zdjety ze snippetu
    }
});

test("gdprhubPageUrl: spacje -> podkreslenia, URL-encoding", () => {
    assert.equal(
        gdprhubPageUrl("Article 5 GDPR"),
        "https://gdprhub.eu/index.php?title=Article_5_GDPR",
    );
});

test("formatGdprhubRows: naglowek + total + licencja w tekscie", () => {
    const data = fixture("gdprhub_search_schrems.json");
    const text = formatGdprhubRows(data, "naglowek:");
    assert.ok(text.includes("Trafien lacznie:"));
    assert.ok(text.includes(GDPRHUB_LICENSE));
});

// --- 1.3.0: deduplikacja, sprostowania, fallback tytulow -------------------

const b = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { type: "literal", value: v }]));
const RT = "http://publications.europa.eu/resource/authority/resource-type/";

test("dedupeRows: sprostowanie REG+CORRIGENDUM -> jeden wiersz oznaczony CORRIGENDUM", () => {
    const rows = [
        b({ work: "w1", celex: "32024R0858R(01)", date: "2024-07-31", type: RT + "REG", title: "Sprostowanie" }),
        b({ work: "w1", celex: "32024R0858R(01)", date: "2024-07-31", type: RT + "CORRIGENDUM", title: "Sprostowanie" }),
        b({ work: "w2", celex: "32024R2105", date: "2024-07-31", type: RT + "REG", title: "Rozporzadzenie" }),
    ];
    const m = dedupeRows(rows);
    assert.equal(m.length, 2);
    assert.deepEqual(m[0].types, ["CORRIGENDUM", "REG"]);
    const cits = buildCitations(rows, "POL");
    assert.equal(cits.length, 2);
    assert.equal(cits[0].document_type, "CORRIGENDUM");
    assert.equal(cits[1].document_type, "REG");
    const text = formatRows(rows, "h:", "POL");
    assert.equal((text.match(/CELEX: 32024R0858R\(01\)/g) ?? []).length, 1);
    assert.ok(text.includes("CORRIGENDUM (sprostowanie do aktu typu REG)"));
});

test("dedupeRows: jeden CELEX na kilku works -> tytul z tego, ktory go ma", () => {
    const rows = [
        b({ work: "hun-only", celex: "62011CJ0080", type: RT + "JUDG" }),
        b({ work: "full", celex: "62011CJ0080", type: RT + "JUDG", title: "Urteil" }),
    ];
    const m = dedupeRows(rows);
    assert.equal(m.length, 1);
    assert.equal(m[0].title, "Urteil");
});

test("tytul: fallback EN oznaczony, potem dowolny jezyk", () => {
    const rows = [
        b({ celex: "A1", type: RT + "REG", titleEn: "English title" }),
        b({ celex: "A2", type: RT + "REG" }),
    ];
    const m = dedupeRows(rows);
    assert.equal(m[0].title, "English title");
    assert.equal(m[0].titleLang, "ENG");
    applyAnyLanguageTitles(m, [b({ celex: "A2", langId: "EST", title: "Eesti" }), b({ celex: "A2", langId: "FRA", title: "Titre" })]);
    assert.equal(m[1].title, "Titre");
    const text = formatRows(m, "h:", "POL");
    assert.ok(text.includes("[ENG - brak tytulu w POL]"));
    assert.ok(text.includes("[FRA - brak tytulu w POL]"));
    const cits = buildCitations(m, "POL");
    assert.equal(cits[0].title_language, "ENG");
    assert.ok(anyLanguageTitlesQuery(["A2"]).includes('"A2"^^xsd:string'));
});

test("search_by_date_range: rodzina REG + domyslne pomijanie sprostowan + EN fallback", () => {
    const q = searchByDateRangeQuery("2024-07-01", "2024-07-31", typeFamilyUris("REG"), "POL", 20);
    for (const t of ["REG", "REG_IMPL", "REG_DEL"]) assert.ok(q.includes(`<${RT}${t}>`));
    assert.ok(q.includes(`FILTER NOT EXISTS { ?work cdm:work_has_resource-type <${CORRIGENDUM_URI}> }`));
    assert.ok(q.includes('?langEn dc:identifier "ENG"'));
    const q2 = searchByDateRangeQuery("2024-07-01", "2024-07-31", null, "ENG", 20, true);
    assert.ok(!q2.includes("CORRIGENDUM"));
    assert.ok(!q2.includes("?titleEn ."));
});

test("search_cjeu: keyword przez indeks bif:contains + dokladny CONTAINS", () => {
    const q = searchCjeuQuery(null, null, null, "Mahagében", "POL", 5);
    assert.ok(q.includes(`?title bif:contains '"Mahagében"'`));
    assert.ok(q.includes('CONTAINS(LCASE(STR(?title)), "mahagében")'));
    assert.equal(freeTextExpression('a "b" personal data'), '"personal" AND "data"');
    assert.equal(freeTextExpression("C-80/11"), null);
});

test("caseNumberCelexCandidates: C-80/11 -> CELEX wyroku/postanowienia/opinii", () => {
    assert.deepEqual(caseNumberCelexCandidates("C-80/11"), ["62011CJ0080", "62011CO0080", "62011CC0080"]);
    assert.deepEqual(caseNumberCelexCandidates("C\u2011311/18", "JUDG"), ["62018CJ0311"]);
    assert.deepEqual(caseNumberCelexCandidates("T-354/24"), ["62024TJ0354", "62024TO0354"]);
    assert.equal(caseNumberCelexCandidates("Schrems"), null);
});

test("formatGdprhubHits: fallback oznaczony + rodzaj dopasowania + licencja", () => {
    const text = formatGdprhubHits(
        { hits: [{ title: "CJEU - C-311/18 - Schrems II", match: "title", snippet: "<b>x</b>" }], fulltextTotal: 0, fallbackUsed: true },
        "h:",
    );
    assert.ok(text.includes("Indeks pelnotekstowy GDPRhub zwrocil 0"));
    assert.ok(text.includes("Dopasowanie: tytul strony"));
    assert.ok(text.includes(GDPRHUB_LICENSE));
    assert.ok(!text.includes("<b>"));
});

console.log(`\nOK offline - ${passed} testow przeszlo.`);
