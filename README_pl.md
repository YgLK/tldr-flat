# TLDR Flat

### Prawdziwy miesięczny koszt mieszkania na wynajem z OLX — liczony lokalnie w przeglądarce.

Chrome MV3 · Lokalny model WebGPU · Bez klucza API i serwera · [English](README.md)

> OLX pokazuje 2 400 zł. W opisie jest +600 zł czynszu i +50 zł za internet. TLDR Flat pokazuje **3 050 zł**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/demo-dark.gif">
  <img src="docs/img/demo-light.gif" width="880" alt="Demo TLDR Flat pokazujące znaczki z prawdziwym kosztem miesięcznym, dymek z rozbiciem kosztów i cytatami pod Alt oraz filtr budżetu na OLX">
</picture>

## Jak to działa

Pole „Czynsz (dodatkowo)” na OLX często jest puste albo ma wpisaną atrapę `0`/`1 zł`, a prawdziwe opłaty kryją się w opisie. TLDR Flat uruchamia w Chrome (WebGPU) mały, dotrenowany model językowy na każdym ogłoszeniu, odrzuca kwoty nieobecne w treści i wpisuje stały koszt miesięczny na kartę.

| Element | Znaczenie |
|---|---|
| `3 950 zł` | Pełny stały koszt miesięczny: najem + podany czynsz administracyjny + obowiązkowe dopłaty |
| `od 3 950 zł` | Dolna granica (żółty): brak kwoty czynszu albo pominięto niepotwierdzoną kwotę |
| `⚡` | Dodatkowe media płatne według zużycia (poza sumą) |
| **Najechanie / `Alt`** | Rozbicie kosztów, kaucja i długość najmu; z `Alt` widać cytaty z opisu ([wszystkie stany](docs/badge.md)) |
| **Filtr budżetu** | Mieszkania powyżej limitu wyszarzają się i spadają na dół; limit jest zapamiętywany |

## Instalacja

Wymaga Chrome 124+ z WebGPU.

1. **Wyeksportuj wagi modelu.** Nie ma ich w repozytorium — wygeneruj `research/data/export/<model>-deepseek-q4f16_1-MLC` skryptem `research/train/export_webllm.py` (zob. [README treningu](research/train/README.md)).
2. **Zbuduj rozszerzenie** (kopiuje wagi i raz pobiera skompilowaną bibliotekę WebLLM dla każdego modelu):
   ```sh
   npm install
   npm run build
   ```
3. **Załaduj w Chrome:** otwórz `chrome://extensions`, włącz **Tryb dewelopera**, wybierz **Załaduj rozpakowane** i wskaż folder `dist/`.
4. **Wejdź na OLX:** otwórz wyszukiwanie mieszkań na wynajem pod `https://www.olx.pl/nieruchomosci/mieszkania/wynajem/` (inne strony, w tym sprzedaż i ogólna strona mieszkań, zostają bez zmian).
5. **Wybierz model (opcjonalnie):** na stronie opcji rozszerzenia możesz przełączyć między **LFM2.5 1.2B** (domyślny, ok. 0,6 s/ogłoszenie, lżejszy) a **Qwen3 1.7B** (odrobinę dokładniejszy, ok. 1 s/ogłoszenie).

## Prywatność

Nic nie opuszcza przeglądarki. Model działa lokalnie, a wagi są częścią rozszerzenia; wyniki są zapisywane w IndexedDB przeglądarki. Żadnej analityki, żadnych serwerów, żadnego klucza API.

## Ograniczenia

- Ogłoszenia są odczytywane ze stanu, który OLX osadza w stronie. Po nawigacji bez przeładowania (paginacja, filtry) rozszerzenie pobiera HTML nowej strony i odczytuje go ponownie.
- Model podaje cały znaczek poprawnie w ok. 88% ogłoszeń (LFM; Qwen ok. 90%). Sprawdzenie kwot dowodzi, że kwota jest w ogłoszeniu, a nie że jest właściwa.
- Model ładuje się kilka sekund po pierwszym ogłoszeniu; po 10 minutach bezczynności jest zwalniany, żeby oddać pamięć GPU. Dzieli GPU z rysowaniem strony przez Chrome, więc czeka, gdy przewijasz albo piszesz.

## Rozwój

```sh
npm test            # node --test na czystych funkcjach
npm run typecheck
```

| Plik | Rola |
|---|---|
| `src/domain.ts` | Wspólne typy |
| `src/olx-state.ts` | Odczyt stanu ogłoszeń osadzonego w stronie OLX |
| `src/student.ts` | Modele, prompt, odczyt odpowiedzi i sprawdzanie kwot |
| `src/costs.ts` | Sumowanie stałych kosztów (`monthlyTotal`) |
| `src/offscreen.ts` | Uruchamianie WebLLM w ukrytej stronie rozszerzenia |
| `src/background.ts` | Przekazywanie zapytań i pamięć podręczna |
| `src/cache.ts` | Pamięć podręczna w IndexedDB |
| `src/content.ts` | Znaczki, dymek i filtr budżetu na OLX |
| `src/options.ts` | Wybór modelu w opcjach rozszerzenia |

## Dokumentacja

*(Po angielsku)*

- [Specyfikacja ekstrakcji](docs/extraction-spec.md) — pola, zasady etykietowania i podział ról między kodem a modelem
- [Wyniki dotrenowania](docs/fine-tuning-results.md) — wybór nauczyciela, trening LoRA, dokładność i szybkość
- [Dziennik decyzji](docs/decisions.md) — jak projekt ewoluował i dlaczego podjęto poszczególne wybory
- [Stany znaczków](docs/badge.md) — przykłady każdego stanu znaczka i dymka
- [Badania i ewaluacja](research/README.md) — skrypty i dowody, że ekstrakcja działa
