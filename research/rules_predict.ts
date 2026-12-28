// Runs the extension's rules (src/rules.ts) for research/regex_baseline.py: one JSON listing per line in, one answer out.
import { readFileSync } from "node:fs";
import { readCosts } from "../src/rules.ts";

type Row = { title: string; description: string; price: number; field: number | null };
const answers = readFileSync(0, "utf8").trimEnd().split("\n").map((line) => {
  const { title, description, price, field } = JSON.parse(line) as Row;
  return JSON.stringify(readCosts(`${title}. ${description}`, price, field));
});
process.stdout.write(answers.join("\n"));
