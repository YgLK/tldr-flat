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
  status.textContent = "Saved";
  setTimeout(() => (status.textContent = ""), 1500);
});

const spend = document.getElementById("spend") as HTMLElement;
const renderSpend = async () => {
  const s = await loadSpend();
  const n = (x: number) => x.toLocaleString("en-US");
  spend.textContent = `Spent $${s.usd.toFixed(4)} on ${n(s.analyzed)} listings (${n(s.fromCache)} from cache) since ${s.since}`;
};
void renderSpend();
chrome.storage.onChanged.addListener((changes) => isSpendChange(changes) && void renderSpend());
document.getElementById("reset")!.addEventListener("click", () => void resetSpend());
