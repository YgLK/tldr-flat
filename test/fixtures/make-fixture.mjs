// Regenerates search.html from the readable ads below. Run: node test/fixtures/make-fixture.mjs
import { writeFileSync } from "node:fs";

const ad = (o) => ({
  id: o.id,
  title: o.title,
  description: o.description,
  url: `https://www.olx.pl/d/oferta/${o.slug}-CID3-ID${o.id}.html`,
  map: { lat: o.lat, lon: o.lon, radius: 7, show_detailed: o.exact ?? false, zoom: 13 },
  params: [
    { key: "m", name: "Powierzchnia", type: "input", value: `${o.area} m²`, normalizedValue: String(o.area) },
    { key: "rooms", name: "Liczba pokoi", type: "select", value: "2 pokoje", normalizedValue: "two" },
    ...(o.rent === undefined ? [] : [{ key: "rent", name: "Czynsz (dodatkowo)", type: "input", value: `${o.rent} zł`, normalizedValue: String(o.rent) }]),
  ],
  price: o.price === undefined ? { budget: false, free: false, exchange: true } : { displayValue: `${o.price} zł`, regularPrice: { value: o.price, currencyCode: "PLN" } },
});

const ads = [
  ad({ id: 9000001, slug: "przykladowa-dwa-pokoje", title: "Dwa pokoje, ul. Przykładowa", area: 45.5, price: 2950, rent: 1, lat: 50.06, lon: 19.94,
    description: "Do wynajęcia 2 pokoje.<br />\nOdstępne 2950 zł. Czynsz administracyjny 480 zł miesięcznie.<br />Ryczałt za media 250 zł.<br />Kaucja 3000 zł &amp; prowizja brak." }),
  ad({ id: 9000002, slug: "kawalerka-bezczynszowe", title: "Kawalerka bezczynszowe", area: 28, price: 2300, lat: 50.07, lon: 19.91,
    description: "<p>Mieszkanie bezczynszowe, wszystkie opłaty w cenie najmu.</p>" }),
  ad({ id: 9000003, slug: "mieszkanie-licznik", title: "Mieszkanie, ul. Testowa 5", area: 52, price: 3400, rent: 600, lat: 50.04, lon: 19.95, exact: true,
    description: "Czynsz do spółdzielni 600 zł. Prąd i woda wg liczników." }),
  ad({ id: 9000004, slug: "zamienie", title: "Zamienię mieszkanie", area: 40, lat: 50.05, lon: 19.92, description: "Bez ceny." }),
];

const state = { listing: { listing: { ads, total_elements: ads.length } }, other: { note: "unrelated" } };
const html = `<!doctype html>
<html><head><title>Mieszkania na wynajem</title></head><body>
<script>window.__SOMETHING_ELSE__ = "x";</script>
<script>window.__PRERENDERED_STATE__ = ${JSON.stringify(JSON.stringify(state))};</script>
<div data-testid="l-card" id="9000001"><a href="/d/oferta/przykladowa-dwa-pokoje-CID3-ID9000001.html">x</a></div>
</body></html>
`;
writeFileSync(new URL("./search.html", import.meta.url), html);
