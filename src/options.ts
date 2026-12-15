import { loadSettings, saveSettings } from "./settings.ts";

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
