import type { Costs, Listing } from "./domain.ts";
import { parseStudent } from "./student.ts";

// Reads a listing's costs with regular expressions: the default extractor, no model needed. It finds every
// amount, gives each one a kind from the closest label word, then applies docs/extraction-spec.md.
// Tune it on the train and validation splits only (research/regex_baseline.py scores it).

const LETTER = "[\\p{L}\\p{N}_]";
const EDGE = `(?:(?<=${LETTER})(?!${LETTER})|(?<!${LETTER})(?=${LETTER}))`;

/** JavaScript's \w, \b and \d know only ASCII: "opłat\w*" would stop before "ł". This makes them Unicode-aware. */
function rx(pattern: string, flags = ""): RegExp {
  const unicode = pattern.replace(/\\[wbd]/g, (m) => (m === "\\w" ? LETTER : m === "\\b" ? EDGE : "\\p{Nd}"));
  return new RegExp(unicode, `iu${flags}`);
}
const r = String.raw;
const any = (...patterns: string[]) => patterns.join("|");

// ---- Amounts ----

const NUM = r`\d{1,3}(?:[ .\u00a0\u202f]\d{3})+(?!\d)|\d{2,5}(?!\d)`;
const CURRENCY = r`(?:zł\w*|zl\b|pln\b|,-)`;
/** "2 800 zł", "1.900,00 zł", and ranges ("1100-1200 zł", "750/780 zł"), where the higher end counts. */
const MONEY = rx(
  r`(?<!\d)(?<!\d[.,])(?<low>${NUM})(?<cents>,\d{1,2}(?!\d)|\.\d{2}(?!\d))?` +
    r`(?:\s*(?:${CURRENCY})?\s*(?:-|–|/|do)\s*(?<high>${NUM})(?:,\d{1,2}(?!\d))?)?\s*(?<currency>${CURRENCY})?`,
  "g",
);
/** A number without a currency is an amount only right after one of these. */
const BARE_AMOUNT = rx(r`(?:\+|czynsz\w*|adm\w*|kaucja|najmu|cena|opłaty)\s*[:\-–]?\s*(?:ok\.?|około)?\s*$`);

// ---- Label words ----

const KINDS = {
  deposit: r`kaucj\w*|depozyt\w*|deposit`,
  once: r`prowizj\w*|rezerwac\w*|notari\w*|jednorazow\w*|commission|reservation|sprzątani\w+ końcow\w+`,
  total: r`razem|łącznie|łączn\w+|w sumie|suma|całkowit\w*|całość|total\b`,
  optional: any(
    r`nieobowiązk\w*|dobrowoln\w*|do wynajmu|wynajęcia|wynająć|do wykupienia|additional|opcj\w*|możliwoś\w*|ewentualn\w*|do wynajęcia`,
    r`dodatkow\w+ płatn\w+|za dodatkową opłatą|za dopłatą|dostępn\w+ miejsc\w+`,
    r`drug\w+ osob\w*|kolejn\w+ osob\w*|za zwierz\w*|zwierzę|optional\w*|second person|pet\b`,
  ),
  parking: r`miejsc\w* (?:w|na) (?:\w+ )?(?:garaż|parking|postoj)\w*|parking\w*|postojow\w*|garaż\w*|komórk\w+ lokatorsk\w+|\bMP\b`,
  admin: any(
    r`czynsz\w*\s*(?:\w+\s+){0,2}?(?:adm\w*|do (?:spółdz|wspól|admin)\w*|dla (?:spółdz|wspól|admin)\w*|spółdz\w*|eksploat\w*)`,
    r`(?:opł\w+|koszt\w*)\s*(?:adm\w*|eksploat\w*|czynszow\w*|stał\w+|miesięczn\w+ adm\w*)|administrac\w*|spółdzielni\w*|wspólnot\w*`,
    r`czynsz\w* (?:dodatkow|spółdz|wspóln)\w*|(?:opł\w+|koszty) (?:do|dla) (?:spółdz|wspól|adm|zgm|tbs|sm)\w*|\badm\b|dodatkow\w+ czynsz\w*`,
    r`service (?:charge|fee)s?|administrat\w+(?: rent| fees?)?|admin\w* fees?`,
  ),
  rent: any(
    r`czynsz\w* (?:za )?(?:naj\w*|wynaj\w*)|odstępn\w*|(?:cena|koszt|opłata|kwota|za)\s*(?:za )?(?:naj\w+|wynaj\w+|mieszkani\w+)`,
    r`(?:czynsz|opłata) (?:podstawow|dla właściciel)\w*|opłata podstawowa|\bnajem\b|\bwynajem\b|\bnajmu\b|cena|dla właściciela|\brent\b|price`,
  ),
  advance: r`zaliczk\w*(?: na)?(?: \w+)?|ryczałt\w*`,
  fixed: r`śmieci\w*|odpad\w*|internet\w*|telewizj\w*|wi-?fi`,
  utility: r`prąd\w*|energi\w*|elektryczn\w*|\bgaz\w*|\bwod\w+|ogrzewani\w*|electricity|\bwater\b|\bgas\b`,
  media: r`\bmedia\w*|\bopłat\w*|rachunk\w*|utilities`,
  czynsz: r`czynsz\w*`,
};
type Kind = keyof typeof KINDS;
/** One named group per kind; on a tie the earlier kind wins. */
const KIND = Object.entries(KINDS).map(([kind, p]) => `(?<${kind}>${p})`).join("|");
const FIRST_KIND = rx(KIND);
const EVERY_KIND = rx(KIND, "g");
const kindOf = (m: RegExpExecArray): Kind => Object.entries(m.groups ?? {}).find(([, v]) => v !== undefined)?.[0] as Kind;

const OPTIONAL = rx(KINDS.optional);
/** "w tym 300 zł zaliczki": part of an amount already counted. */
const PART_OF = rx(r`(?:w tym|zawiera\w*|wlicz\w*)[^+\d]{0,25}$`);
const AFTER_PLUS = rx(r`(?:\+|plus|oraz|\bi)\s*(?:ok\.?|około)?\s*$`);
const NEXT_ITEM = rx(r`[+,;•*|]|\.\s|\s[-–]\s(?=\w+ ?\w* ?:)|\s(?:oraz|plus|kaucja|czynsz \w+:)`);
const ITEM_START = /\.\s(?=[A-ZŁŚŻ])|[;•*]/u;

type Found = { pln: number; kind: Kind | null; part: boolean; labelAfter: boolean; before: string; after: string };

/** Bold and other styled digits ("𝟐𝟓𝟎𝟎") count as digits. */
const toInt = (s: string) => Number(s.normalize("NFKC").replace(/\D/g, ""));

/** Every amount in the text with the kind of its closest label. */
function findAmounts(text: string): Found[] {
  const found: Found[] = [];
  const matches = [...text.matchAll(MONEY)].filter((m) => m.groups?.currency || BARE_AMOUNT.test(text.slice(Math.max(0, m.index - 30), m.index)));
  let prevEnd = 0;
  matches.forEach((m, i) => {
    const { low = "", cents, high } = m.groups ?? {};
    const a = toInt(low) + (cents && Number(cents.slice(1).padEnd(2, "0")) >= 50 ? 1 : 0);
    const b = high ? toInt(high) : 0;
    const end = m.index + m[0].length;
    const before = text.slice(Math.max(prevEnd, m.index - 110), m.index);
    // A label after the amount only counts inside the same item.
    const rest = text.slice(end, Math.min(matches[i + 1]?.index ?? text.length, end + 45));
    const after = rest.replace(/^[ \-–(]+/u, "").split(NEXT_ITEM)[0] ?? "";
    // Parentheses hold details, not the label, unless there is no other.
    const item = before.split(ITEM_START).at(-1) ?? "";
    const inOrder = (s: string) => [...s.matchAll(EVERY_KIND)].map(kindOf);
    let kinds = inOrder(item.replace(/\([^()]*\)/g, " "));
    if (!kinds.length) kinds = inOrder(item);
    const next = FIRST_KIND.exec(after);
    const nextKind = next && kindOf(next);
    const labelTouches = next !== null && next.index <= 2;

    let kind: Kind | null = kinds.at(-1) ?? nextKind;
    let labelAfter = labelTouches && !kinds.length;
    // An admin fee or an advance outranks the utilities it lists.
    if (kind && ["utility", "fixed", "media", "advance", "czynsz"].includes(kind)) {
      if (kinds.includes("admin")) kind = "admin";
      else if (kinds.includes("advance")) kind = "advance";
    }
    if (nextKind && AFTER_PLUS.test(before)) {
      kind = nextKind; // "+ 500 zł czynsz"
    } else if (nextKind && labelTouches && kinds.length && found.at(-1)?.labelAfter && prevEnd >= m.index - 110
      && /^[^\p{Nd},;:.+•*]{0,45}$/u.test(text.slice(prevEnd, m.index))) {
      // "500 zł czynsz administracyjny 300 zł zaliczka na prąd": in such a list every label follows its amount.
      kind = nextKind;
      labelAfter = true;
    }
    found.push({ pln: a < b && b <= 2 * a ? b : a, kind, part: PART_OF.test(before), labelAfter, before, after });
    prevEnd = end;
  });
  return found;
}

// ---- Phrases about the whole listing ----

/** The text says outright that there is no admin fee; beats OLX's fee field. */
const NO_FEE = rx(r`brak (?:opłat\w* adm|czynszu)|bez czynszu|bezczynszow|czynsz\w* adm\w*\s*[:\-–]?\s*(?:brak|0 ?zł)`);
/** The price already covers the fees; the fee field beats this. */
const INCLUDED = rx(any(
  r`w tym czynsz|nie ma (?:żadnych )?dodatkow|brak (?:dodatkow\w+ )?opłat|(?:wraz )?z opłatami(?! dodat)|(?:0|zero) (?:zł )?czynsz`,
  r`czynsz\w*[^.\d]{0,25}\b0 ?zł|uwzględnia opłat|bezczynszow|bez czynsz|brak czynszu|czynsz\w*[^.\d]{0,30}(?:w cenie|wliczon|zawart)`,
  r`(?:w cen\w+|zawiera|wliczon\w*|obejmuje)[^.\d]{0,40}(?:czynsz|opłat\w* adm|administrac)`,
  r`(?:zł|zl|pln)[^.\d+]{0,20}(?:z|wraz z|ze) (?:wszystkimi )?(?:opłatami|czynszem|mediami)`,
  r`(?:wszystkie|wszelkie) opłaty (?:w cenie|wliczone)|media w cenie|(?:zawiera|obejmuje) wszystk`,
  r`bez (?:żadnych )?dodatkowych (?:kosztów|opłat)`,
));
const TWO_SEASONS = rx(r`\blat[oe]\w*|\bzim\w+|sezon\w* grzew|w sezonie`);

const UTILITY = r`(?:prąd\w*|prad\b|energi\w*|gaz\b|gazu\b|wod[aęy]\b|medi[aó]\w*|ogrzewani\w*|licznik\w*|światł\w*|rachunk\w*|electricity|utilities)`;
/** Said outright: usage decides. */
const BY_USAGE = rx(any(
  r`zużyci|zuzyci|licznik(?:ów|owe|a|i|owo)\b|opomiarow|wskaza\w+|wg\.? (?:faktur|rachunk)|według (?:faktur|rachunk|stawek)|consumption|usage`,
));
/** Implied: a utility on top of the listed costs. */
const ON_TOP = rx(any(
  r`\+\s*(?:(?:opłat\w*|koszt\w*)\s*[/(]?\s*(?:za )?)?(?:\w+ i )?${UTILITY}|(?:plus|oraz)\s*(?:opłat\w* (?:za )?)?${UTILITY}`,
  r`dodatkow\w*[\s:(]*(?:\w+ ){0,3}${UTILITY}|${UTILITY}(?: \w+){0,3} dodatkow\w*`,
  r`(?:oprócz|poza|bez) (?:opłat za )?${UTILITY}|${UTILITY}[^.\d]{0,25}(?:płatn\w+ osobno|osobno|po stronie najemcy)`,
  r`(?:dochodz\w+|doliczyć|opłaty za)[^.\d]{0,30}${UTILITY}`,
  r`(?:zł|zl|pln|mies\w*|mc|m-c)\.?\s*[,;•*\-–]*\s*(?:prąd|energia elektryczna|gaz)\b`,
  r`(?:prąd|prad|gaz|energia elektryczna|energia)\s*[:(/–\-]*\s*(?:ok\w*\.?|ca\.?|około|to|średnio)*\s*\d{2,3}`,
));
// Phrases that look like the two above and are not: "bez względu na zużycie", "zaliczka na zużycie",
// "media 400 zł" (a fixed sum), and utilities listed inside an advance or an included amount.
const FIXED_REGARDLESS = rx(
  r`(?:bez względu na|niezależn\w+ od|nie są zależne od)[^.]{0,40}?(?:zużyci\w*|pory roku)|regardless of[^.]{0,30}(?:usage|consumption)`, "g");
const USAGE_ADVANCE = rx(r`zaliczk\w* na (?:poczet )?zużyci\w*`, "g");
const MEDIA_SUM = rx(r`(?:\+\s*|plus\s*)?(?:\w+ )?(?:opłat\w*|koszt\w*)?\s*(?:za|na)?\s*medi\w+\s*[:\-–(]*\s*\d{3}`, "g");
const COVERED = rx(r`(?:zaliczk\w*|ryczałt\w*|w tym|zawiera\w*|obejmuj\w*|wliczon\w*|w cenie)[^.\d+]{0,60}`, "g");

function isMetered(text: string): boolean {
  const t = text.replace(FIXED_REGARDLESS, " ").replace(USAGE_ADVANCE, "zaliczka").replace(MEDIA_SUM, " ");
  return BY_USAGE.test(t) || ON_TOP.test(t.replace(COVERED, " "));
}

const PARK = r`(?:parking|postojow|garaż|garaz)\w*`;
const OFFERED = r`(?:opcj\w*|możliwoś\w*|dodatkow\w+ opłat\w*|nieobowiązk\w*|chętnych|do wynajęcia|wynająć|dokupi\w*)`;
const PARKING_OPTION = rx(r`${OFFERED}[^.\d]{0,60}${PARK}|${PARK}[^.\d]{0,40}${OFFERED}`);
/** For a second person, or once a year. */
const NOT_MONTHLY_FOR_ONE = rx(r`^(?:[/\s]*(?:przy |dla |za )?(?:2|dw\w+)\s*os|[/\s]*(?:na |za )?rok|[/\s]*rocznie)`);
const ESTIMATE = rx(r`zużyci|licznik|ok\.|około|szacun|średni`);
const TWO_RENTS = rx(r`kaucj\w*[^.]{0,50}(?:dwukrotno|dwóch|dwu)`);
const ONE_RENT = rx(r`kaucj\w*[^.]{0,50}(?:jednomiesięczn|równowarto|jednokrotno|jednego|wysokości (?:czynszu|odstępnego))`);

/** The students' answer format (parseStudent reads both). */
export type RawCosts = {
  rent: number;
  admin_status: "stated" | "none" | "unknown";
  admin: number;
  extras: number[];
  metered: boolean;
  deposit: number | null;
};

export function readCosts(source: string, listedPrice: number, rentField: number | null): RawCosts {
  // Long runs of spaces and very long "words" make the patterns backtrack for seconds; neither says anything.
  const text = source.replace(/\s+/g, " ").replace(/[\p{L}\p{N}_]{80,}/gu, " ");
  const price = Math.round(listedPrice);
  const field = rentField !== null && rentField >= 20 ? Math.round(rentField) : null;
  const amounts = findAmounts(text);
  const ofKind = (kind: Kind, keep: (a: Found) => boolean) => amounts.filter((a) => a.kind === kind && keep(a)).map((a) => a.pln);

  // Rent: the price, unless the text labels another rent. Price + fee field in one sum stays split.
  const rents = ofKind("rent", (a) => a.pln >= 0.55 * price && a.pln <= 1.6 * price);
  let rent = price;
  if (rents[0] !== undefined && !rents.includes(price) && !(field !== null && Math.abs(rents[0] - price - field) <= 1)) rent = rents[0];

  // Admin fee: an explicit label, then a plain "czynsz", then a lone "media" or "opłaty" sum, then OLX's field.
  const isFee = (a: Found) => a.pln >= 50 && a.pln < 1.1 * price && a.pln !== price && !a.part;
  const explicit = ofKind("admin", isFee);
  const plain = ofKind("czynsz", isFee);
  const fees = [explicit, plain, ofKind("media", isFee)].find((g) => g.length);
  let status: RawCosts["admin_status"] = "unknown";
  let admin = 0;
  if (fees) {
    status = "stated";
    admin = field !== null && fees.includes(field) ? field : fees[0]!;
    if (fees === explicit && fees.length > 1 && TWO_SEASONS.test(text)) admin = Math.max(...fees);
  } else if (NO_FEE.test(text)) {
    status = "none";
  } else if (field !== null) {
    status = "stated";
    admin = field;
  } else if (INCLUDED.test(text)) {
    status = "none";
  }

  // Extras: advances, waste, internet, parking tied to the flat, and media next to a separate admin fee.
  const extras: number[] = [];
  for (const a of amounts) {
    if (extras.includes(a.pln) || a.pln === admin || a.pln === rent || a.pln >= 0.5 * price || a.pln < 10 || a.part) continue;
    const context = `${a.before} ${a.after}`;
    if (OPTIONAL.test(context) || NOT_MONTHLY_FOR_ONE.test(a.after)) continue;
    const counts =
      a.kind === "advance" || a.kind === "fixed" ||
      (a.kind === "parking" && !PARKING_OPTION.test(text)) ||
      (a.kind === "media" && (explicit.length > 0 || plain.length > 0) && !ESTIMATE.test(context));
    if (counts) extras.push(a.pln);
  }

  const deposit = ofKind("deposit", (a) => a.pln >= 300)[0] ?? (TWO_RENTS.test(text) ? 2 * rent : ONE_RENT.test(text) ? rent : null);
  return { rent, admin_status: status, admin, extras, metered: isMetered(text), deposit };
}

/** The listing's costs by rule, through the same grounding check as the model's answers. */
export function ruleCosts(l: Listing): Costs {
  return parseStudent(readCosts(`${l.title}. ${l.description}`, l.price, l.rentField), l);
}
