# TLDR Flat

**Prawdziwy miesięczny koszt mieszkania w jednej linijce.** Rozszerzenie Chrome (Manifest V3) do wyszukiwania mieszkań na OLX.

[English](README.md)

Pole „Czynsz (dodatkowo)” na OLX często jest puste albo wpisano w nie 0 lub 1 zł, a prawdziwe opłaty są dopiero w opisie. TLDR Flat prosi model językowy o wypisanie kosztów, każdy z dosłownym cytatem z ogłoszenia, odrzuca te, których cytatu w ogłoszeniu nie ma, a resztę sumuje w kodzie. Każda karta ogłoszenia dostaje znaczek, np. `3 950 zł +? ⚡`:

- kwota to najem + podany czynsz administracyjny + obowiązkowe stałe dopłaty
- `+?` oznacza, że czynszu administracyjnego nigdzie nie podano
- `⚡` oznacza, że część mediów jest płatna osobno według zużycia i nie wchodzi w sumę (które to media, zależy od ogłoszenia)
- po najechaniu na znaczek widać każdą pozycję z jej cytatem

Nad wynikami jest pole z miesięcznym budżetem. Mieszkania, których najlepiej znana suma go przekracza, spadają na koniec listy i są wyszarzone. Zanim model odpowie, najlepiej znana suma to cena plus pole czynszu z OLX (0 i 1 zł są pomijane); sumy mogą tylko rosnąć, więc mieszkanie ponad limitem nigdy pod niego nie wraca. Limit jest zapamiętywany między stronami.

Pola, zasady etykietowania i to, kto co wyciąga, opisuje [docs/extraction-spec.md](docs/extraction-spec.md) (po angielsku).
Prace nad zastąpieniem modelu z API małym modelem działającym w przeglądarce (etykietowanie, wybór nauczyciela, trening LoRA, wyniki) są w [docs/fine-tuning-results.md](docs/fine-tuning-results.md) (po angielsku).

Dowody, że ekstrakcja działa, są w `research/README.md`.

## Instalacja

```sh
npm install
npm run build
```

Otwórz `chrome://extensions`, włącz tryb dewelopera, wybierz „Załaduj rozpakowane” i wskaż folder `dist/`. Potem otwórz stronę opcji rozszerzenia i wpisz swój klucz API OpenRouter (domyślny model to `anthropic/claude-haiku-5.5`). Wejdź na wyszukiwanie mieszkań na OLX pod `https://www.olx.pl/nieruchomosci/mieszkania/`.

Bez klucza znaczki pokazują „ustaw klucz” i prowadzą do strony opcji.

## Rozwój

```sh
npm test            # node --test na czystych funkcjach
npm run typecheck
```

Układ kodu: `src/domain.ts` (typy), `src/olx-state.ts` (odczyt stanu osadzonego w stronie), `src/costs.ts` (sprawdzanie cytatów i `monthlyTotal`), `src/openrouter.ts` i `src/prompt.ts` (wywołanie modelu), `src/cache.ts` (IndexedDB), `src/background.ts`, `src/content.ts`, `src/options.ts`.

## Prywatność

Tytuł, cena, pole czynszu i opis ogłoszenia są wysyłane do OpenRouter z Twoim własnym kluczem API, raz na ogłoszenie (wyniki są zapisywane w IndexedDB przeglądarki). Nic innego nie opuszcza przeglądarki: żadnej analityki, żadnych innych serwerów. Klucz leży w `chrome.storage.local` na Twoim komputerze, niezaszyfrowany. Strona opcji pokazuje łączne wydatki na OpenRouter (`usage.cost`, które OpenRouter zwraca przy każdym wywołaniu), zapisane lokalnie, z możliwością wyzerowania.

## Ograniczenia

- Ogłoszenia są odczytywane ze stanu, który OLX osadza w stronie. Po nawigacji bez przeładowania (paginacja, filtry) rozszerzenie pobiera HTML nowej strony i odczytuje go ponownie.
- Sprawdzenie cytatu dowodzi, że cytat jest w ogłoszeniu, a nie że model dobrze odczytał kwotę.
