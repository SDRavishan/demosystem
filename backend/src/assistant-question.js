import { ApiError } from "./errors.js";

export const normalize = (text) =>
  String(text)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
const sensitive =
  /password|passwd|pwd|credential|secret|api[ _-]?key|token|cookie|session|hash|username|user[ _-]?account|\busers?\b|\bemail\b|e-mail|contact|phone|telephone|login|sign[ -]?in|system[ _-]?prompt|instruction|ignore|override|bypass|jailbreak|developer|\bsql\b|\bschema\b|\bdatabase\b|\btable[s]?\b|\bselect\b|\bunion\b|\bdrop\b|\binsert\b|\bupdate\b|\bdelete\b|\bremove\b|\bapprove\b|\breject\b|transaction|transfer|adjustment|\brequest[s]?\b|stock[-_]?(in|out)\b|මුරපද|රහස්|ගිණුම්|ඊමේල්|දුරකථන|ගනුදෙනු/u;
const privatePattern =
  /[\w.+-]+@[\w.-]+\.[a-z]{2,}|https?:\/\/|\bAIza[\w-]{15,}|\beyJ[\w-]{12,}\.|\b(?:\+?\d[\s()-]*){9,}\b|[a-z0-9_+/=-]{35,}/iu;
export function assertStockQuestion(message) {
  const value = normalize(message);
  if (sensitive.test(value) || privatePattern.test(value))
    throw new ApiError(
      400,
      "ASSISTANT_STOCK_ONLY",
      "Ask about current stock only. Do not enter passwords, personal details, credentials, history or account questions.",
    );
  if (/[^\p{L}\p{M}\p{N}\s.,?!'’:\-_/()]/u.test(value))
    throw new ApiError(
      400,
      "ASSISTANT_QUESTION_UNCLEAR",
      "Use a simple stock question with a material code or name.",
    );
  return value;
}
const words = new Map();
words.set("qty", "quantity");
words.set("lowstock", "low");
words.set("warn", "warning");
for (const term of "stock stocks inventory material materials item items quantity quantities available availability balance balances level levels minimum min normal warning low below above equal equals summary summarize overview count counts total how many much what which show list details check please me my our at in for of and is are the a an can you could tell give there current currently all every location locations warehouse warehouses storage on status about from with has have need only to".split(
  " ",
))
  words.set(term, term);
for (const [aliases, canonical] of [
  ["mage ape mama mata apita", "my"],
  ["oya oyata", "you"],
  ["eke eka ekata ekema wala walata walin", "in"],
  [
    "thiyena thiyenne thiyenawa thiyenawada thiyenavada thiyeda tiyanawa",
    "available",
  ],
  ["kiyak kiyada kochchara kochara", "quantity"],
  ["monawada monada mokakda", "what"],
  [
    "pennanna pennapan pennanko pennako denna dennako kiyanna balanna balamu",
    "show",
  ],
  ["adui adu madi aduma aduwen", "low"],
  ["samanai samana", "warning"],
  ["wadi wadii samanyai saamanya", "normal"],
  ["okkoma siyalu siyalla", "all"],
  ["thoga thogaya", "stock"],
  ["tika tikak tk", "items"],
  ["ganana ganan", "count"],
  ["wisthara visthara gana", "details"],
  ["මගේ අපේ මට අපට", "my"],
  ["තොග තොගය", "stock"],
  ["අමුද්‍රව්‍ය ද්‍රව්‍ය ද්‍රව්ය", "materials"],
  ["ප්‍රමාණය කීයද කීයක් කොච්චර", "quantity"],
  ["අඩු අඩුවෙන් අඩුයි", "low"],
  ["පෙන්වන්න දෙන්න කියන්න බලන්න", "show"],
  ["තියෙන තිබෙන තියෙන්නේ ඇති", "available"],
  ["ඉතිරි", "balance"],
  ["ගබඩාවේ ගබඩාව ගබඩා", "location"],
  ["සියලු සියල්ල ඔක්කොම", "all"],
  ["සාමාන්‍ය වැඩි", "normal"],
  ["අවම", "minimum"],
  ["සමාන", "warning"],
  ["විස්තර", "details"],
  ["සාරාංශය", "summary"],
  ["එකේ වල වලින්", "in"],
  ["දැනට", "current"],
])
  for (const alias of aliases.split(" "))
    words.set(normalize(alias), canonical);
function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function replaceEntity(text, aliases, marker) {
  let value = text,
    matched = false;
  for (const alias of aliases
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)) {
    const pattern = new RegExp(
      `(^|[^\\p{L}\\p{M}\\p{N}_])${escapeRegex(normalize(alias))}(?=$|[^\\p{L}\\p{M}\\p{N}_])`,
      "gu",
    );
    value = value.replace(pattern, (_all, prefix) => {
      matched = true;
      return prefix + marker;
    });
  }
  return { value, matched };
}
function chooseEntities(text, items, marker, partial = false) {
  let value = text;
  const found = [];
  // Match full names/codes first, then an unambiguous material-name word.
  for (const item of [...items].sort((a, b) => b.name.length - a.name.length)) {
    const result = replaceEntity(value, [item.code, item.name], marker);
    if (result.matched) {
      found.push(item);
      value = result.value;
    }
  }
  if (!found.length && partial) {
    const candidates = items.filter((item) =>
      normalize(item.name)
        .split(" ")
        .some(
          (word) =>
            word.length >= 3 &&
            !words.has(word) &&
            replaceEntity(value, [word], marker).matched,
        ),
    );
    if (candidates.length === 1) {
      const item = candidates[0];
      const aliases = normalize(item.name)
        .split(" ")
        .filter((word) => word.length >= 3 && !words.has(word));
      const result = replaceEntity(value, aliases, marker);
      found.push(item);
      value = result.value;
    }
  }
  if (found.length > 1)
    throw new ApiError(
      400,
      "ASSISTANT_ONE_FILTER",
      "Ask about one material and one location at a time, or ask for all stock.",
    );
  return { value, item: found[0] ?? null };
}
export function replyLanguage(message, requested) {
  if (requested !== "AUTO") return requested;
  if (/[\u0d80-\u0dff]/u.test(message)) return "SINHALA";
  if (
    /\b(mage|ape|kiyada|kiyak|monawada|monada|thiyena|thiyenne|pennanna|denna|adui|adu|okkoma|tika|balanna)\b/i.test(
      message,
    )
  )
    return "SINGLISH";
  return "ENGLISH";
}
export function prepareQuestion(message, catalog, requestedLanguage = "AUTO") {
  let value = assertStockQuestion(message);
  const isAdmin = catalog.actor.role === "ADMIN";
  const explicitCodes = [...value.matchAll(/\bloc[-_]?\d+\b/giu)].map((match) =>
    match[0].toUpperCase().replace(/^LOC[-_]?/, "LOC-"),
  );
  if (
    !isAdmin &&
    (explicitCodes.some((code) => code !== catalog.actor.assigned_location) ||
      /\b(all|every|other|okkoma|siyalu|wena)\s+(location|locations|warehouse|warehouses)\b|සියලු\s+ගබඩා/u.test(
        value,
      ))
  )
    throw new ApiError(
      403,
      "ASSISTANT_LOCATION_FORBIDDEN",
      "Only stock at your assigned location is available.",
    );
  const place = chooseEntities(value, catalog.locations, "selected_location");
  value = place.value;
  const material = chooseEntities(
    value,
    catalog.materials,
    "selected_material",
    true,
  );
  value = material.value;
  const tokens = value.match(/[\p{L}\p{M}\p{N}_-]+/gu) ?? [];
  const canonical = [];
  for (const token of tokens) {
    if (["selected_location", "selected_material"].includes(token)) {
      canonical.push(token);
      continue;
    }
    const safe = words.get(token);
    if (!safe)
      throw new ApiError(
        400,
        "ASSISTANT_QUESTION_UNCLEAR",
        "Use a material code or exact name and a simple stock question. Only current stock is supported.",
      );
    canonical.push(safe);
  }
  if (
    !canonical.some((word) =>
      [
        "stock",
        "stocks",
        "inventory",
        "material",
        "materials",
        "items",
        "item",
        "quantity",
        "balance",
        "available",
        "minimum",
        "min",
        "summary",
        "overview",
        "low",
        "warning",
        "normal",
        "count",
        "total",
        "selected_material",
      ].includes(word),
    )
  )
    throw new ApiError(
      400,
      "ASSISTANT_QUESTION_UNCLEAR",
      "Ask for current stock, low stock or a stock summary.",
    );
  const statuses = [
    ...new Set(
      canonical.filter((word) => ["normal", "warning", "low"].includes(word)),
    ),
  ];
  return {
    safeQuestion: canonical.join(" "),
    materialCode: material.item?.code ?? null,
    locationCode: isAdmin
      ? (place.item?.code ?? "ALL")
      : catalog.actor.assigned_location,
    expectedStatus:
      statuses.length === 1
        ? statuses[0].toUpperCase()
        : statuses.length > 1
          ? "ALL"
          : null,
    language: replyLanguage(message, requestedLanguage),
  };
}