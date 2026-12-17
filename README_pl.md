# TLDR Flat

OLX pokazuje 2 400 zł. W opisie jest +600 zł czynszu i +50 zł za internet. TLDR Flat pokazuje **3 050 zł**.

Mały model AI działa w Twojej przeglądarce, czyta każde mieszkanie na stronie wyników OLX i wpisuje na jego kartę prawdziwy miesięczny koszt. Bez klucza API i bez serwera: nic nie opuszcza Twojego komputera.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/demo-dark.gif">
  <img src="docs/img/demo-light.gif" width="880" alt="Demo TLDR Flat pokazujące znaczki z prawdziwym kosztem miesięcznym, dymek z rozbiciem kosztów i cytatami pod Alt oraz filtr budżetu na OLX">
</picture>

Rozszerzenie Chrome (Manifest V3) do wyszukiwania mieszkań na OLX.

[English](README.md)

Pole „Czynsz (dodatkowo)” na OLX często jest puste albo wpisano w nie 0 lub 1 zł, a prawdziwe opłaty są dopiero w opisie. TLDR Flat uruchamia w przeglądarce (WebGPU) mały, dotrenowany model językowy, który czyta każde ogłoszenie i podaje najem, czynsz administracyjny, inne stałe opłaty, informację, czy media są płatne wg zużycia, oraz kaucję. Kod odrzuca każdą kwotę, której w ogłoszeniu nie ma, a resztę sumuje. Każda karta ogłoszenia dostaje znaczek, np. `3 950 zł ⚡`:

- kwota to najem + podany czynsz administracyjny + obowiązkowe stałe dopłaty
- `od 3 950 zł` na żółtym znaczku oznacza, że to dolna granica: czynszu administracyjnego nigdzie nie podano albo model podał kwotę, której w ogłoszeniu nie ma, i została pominięta
- `⚡` oznacza, że część mediów jest płatna osobno według zużycia i nie wchodzi w sumę (które to media, zależy od ogłoszenia)
- po najechaniu na znaczek widać każdą pozycję, sumę, to, czego nie wliczono, kaucję i długość najmu; z wciśniętym Alt widać też fragment ogłoszenia, z którego pochodzi każda kwota. Przykłady wszystkich przypadków: [docs/badge.md](docs/badge.md) (po angielsku)

Nad wynikami jest pole z miesięcznym budżetem. Mieszkania, których najlepiej znana suma go przekracza, spadają na koniec listy i są wyszarzone. Zanim model odpowie, najlepiej znana suma to cena plus pole czynszu z OLX (0 i 1 zł są pomijane); sumy mogą tylko rosnąć, więc mieszkanie ponad limitem nigdy pod niego nie wraca. Limit jest zapamiętywany między stronami.

Pola, zasady etykietowania i to, kto co wyciąga, opisuje [docs/extraction-spec.md](docs/extraction-spec.md) (po angielsku).
Wersja próbna (proof of concept) korzystała z Claude Haiku przez OpenRouter. Jak powstał lokalny model, który go zastąpił (etykietowanie, wybór nauczyciela, trening LoRA, dokładność i szybkość), opisuje [docs/fine-tuning-results.md](docs/fine-tuning-results.md) (po angielsku).

Jak projekt ewoluował krok po kroku i dlaczego podjęto poszczególne decyzje: [docs/decisions.md](docs/decisions.md) (po angielsku).

Dowody, że ekstrakcja działa, są w `research/README.md`.

## Instalacja

```sh
npm install
npm run build
```

Wag modelu nie ma w repozytorium. Build kopiuje je z `research/data/export/<model>-deepseek-q4f16_1-MLC`, które tworzy `research/train/export_webllm.py` (zob. README treningu), i raz pobiera skompilowaną bibliotekę WebLLM dla każdego modelu.

Otwórz `chrome://extensions`, włącz tryb dewelopera, wybierz „Załaduj rozpakowane” i wskaż folder `dist/`. Wejdź na wyszukiwanie mieszkań na wynajem na OLX pod `https://www.olx.pl/nieruchomosci/mieszkania/wynajem/`. Inne strony, w tym mieszkania na sprzedaż i ogólna strona mieszkań, która miesza wynajem ze sprzedażą, zostają bez zmian. Na stronie opcji wybierasz model: LFM2.5 1.2B (domyślny, ok. 0,6 s na ogłoszenie, mniej obciąża przeglądarkę) albo Qwen3 1.7B (odrobinę dokładniejszy, ok. 1 s). Wymaga Chrome 124 lub nowszego z WebGPU.

## Rozwój

```sh
npm test            # node --test na czystych funkcjach
npm run typecheck
```

Układ kodu: `src/domain.ts` (typy), `src/olx-state.ts` (odczyt stanu osadzonego w stronie), `src/student.ts` (modele, ich prompt, odczyt odpowiedzi i sprawdzanie kwot), `src/costs.ts` (`monthlyTotal`), `src/offscreen.ts` (uruchamia model przez WebLLM w ukrytej stronie rozszerzenia), `src/background.ts` (pamięć podręczna i przekazywanie), `src/cache.ts` (IndexedDB), `src/content.ts`, `src/options.ts`.

## Prywatność

Nic nie opuszcza przeglądarki. Model działa lokalnie, a wagi są częścią rozszerzenia; wyniki są zapisywane w IndexedDB przeglądarki. Żadnej analityki, żadnych serwerów, żadnego klucza API.

## Ograniczenia

- Ogłoszenia są odczytywane ze stanu, który OLX osadza w stronie. Po nawigacji bez przeładowania (paginacja, filtry) rozszerzenie pobiera HTML nowej strony i odczytuje go ponownie.
- Model podaje cały znaczek poprawnie w ok. 88% ogłoszeń (LFM; Qwen ok. 90%). Sprawdzenie kwot dowodzi, że kwota jest w ogłoszeniu, a nie że jest właściwa.
- Model ładuje się kilka sekund po pierwszym ogłoszeniu; po 10 minutach bezczynności jest zwalniany, żeby oddać pamięć GPU. Dzieli GPU z rysowaniem strony przez Chrome, więc czeka, gdy przewijasz albo piszesz.
