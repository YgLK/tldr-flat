import { formatInt, plural } from "./badge.ts";
import { loadSettings, saveSettings } from "./settings.ts";
import { isSpendChange, loadSpend, resetSpend } from "./spend.ts";

const key = document.getElementById("key") as HTMLInputElement;
const model = document.getElementById("model") as HTMLInputElement;
const status = document.getElementById("status") as HTMLElement;

void loadSettings().then((s) => {
  key.value = s.apiKey;
  model.value = s.model;
});

document.getElementById("save")!.addEventListener("click", async () => {
  await saveSettings({ apiKey: key.value, model: model.value });
  model.value = (await loadSettings()).model;
  status.textContent = "Zapisano";
  setTimeout(() => (status.textContent = ""), 1500);
});

const spend = document.getElementById("spend") as HTMLElement;
const renderSpend = async () => {
  const s = await loadSpend();
  const usd = s.usd.toFixed(4).replace(".", ",");
  const listings = plural(s.analyzed, "ogłoszenie", "ogłoszenia", "ogłoszeń");
  spend.textContent = `Wydano ${usd} USD na ${formatInt(s.analyzed)} ${listings} (${formatInt(s.fromCache)} z pamięci podręcznej, bez kosztu) od ${s.since}`;
};
void renderSpend();
chrome.storage.onChanged.addListener((changes) => isSpendChange(changes) && void renderSpend());
document.getElementById("reset")!.addEventListener("click", () => void resetSpend());
