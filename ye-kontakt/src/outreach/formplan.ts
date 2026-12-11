/** Опис поля, як його бачить браузер (серіалізується з page.evaluate). */
export interface FieldInfo {
  ei: number; tag: string; type: string; name: string; id: string; placeholder: string; label: string;
  required: boolean; visible: boolean;
}
export interface FormInfo { fi: number; role: string; action: string; cls: string; text: string; fields: FieldInfo[] }

export type Kind = "name" | "email" | "phone" | "message" | "subject" | "other";

const has = (f: FieldInfo, re: RegExp) => re.test(`${f.name} ${f.id} ${f.placeholder} ${f.label}`);

/** Обов'язкове поле: атрибут required або зірочка в підписі/плейсхолдері. */
export const isRequired = (f: FieldInfo) => f.required || /\*\s*$|\*\s*:/.test(`${f.label}`) || /\*\s*$/.test(f.placeholder);

export function classifyField(f: FieldInfo): Kind {
  if (f.tag === "textarea") return "message";
  if (f.type === "email" || has(f, /e-?mail|пошт|почт/i)) return "email";
  if (f.type === "tel" || has(f, /phone|tel\b|телеф|номер/i)) return "phone";
  if (has(f, /subject|тема/i)) return "subject";
  // однорядкове поле під текст не годиться для листа — лише textarea
  if (has(f, /message|comment|коментар|повідомл|сообщ|питання|вопрос|text/i)) return "other";
  if (has(f, /name|ім.?я|имя|піб|фіо/i)) return "name";
  return "other";
}

const SKIP_TYPES = new Set(["hidden", "submit", "button", "reset", "image", "file", "checkbox", "radio", "search", "password"]);

export interface Plan { fi: number; fills: Array<{ ei: number; kind: Kind }>; }
export type PlanResult = { ok: true; plan: Plan } | { ok: false; reason: string };

/**
 * Обирає форму зворотного зв'язку і план заповнення.
 * Пропускаємо: пошук, логін, форми без поля для тексту, форми з обов'язковими полями, які ми чесно
 * заповнити не можемо (телефон — у нас ще немає номера; невідомі обов'язкові поля).
 */
export function planForm(forms: FormInfo[]): PlanResult {
  let lastReason = "no_form";
  for (const f of forms) {
    if (/search/i.test(`${f.role} ${f.cls} ${f.action}`)) continue;
    // відгуки, вакансії, пропозиції постачальників, завантаження файлів — не форма для власника
    if (f.fields.some((x) => x.type === "file")) { lastReason = "file_upload_form"; continue; }
    if (/відгук|отзыв|review|ваканс|резюме|постачальник|поставщик|партнер/i.test(`${f.text} ${f.fields.map((x) => x.placeholder + " " + x.label).join(" ")}`)) { lastReason = "not_owner_form"; continue; }
    const fields = f.fields.filter((x) => x.visible && !SKIP_TYPES.has(x.type) && x.tag !== "select");
    if (fields.some((x) => x.type === "password")) continue;
    const kinds = fields.map((x) => ({ x, k: classifyField(x) }));
    if (!kinds.some((k) => k.k === "message")) { lastReason = "no_message_field"; continue; }
    const reqPhone = kinds.some((k) => k.k === "phone" && isRequired(k.x));
    if (reqPhone) { lastReason = "phone_required"; continue; }
    const reqOther = kinds.some((k) => k.k === "other" && isRequired(k.x));
    if (reqOther) { lastReason = "unknown_required_field"; continue; }
    // обов'язкові select/checkbox (згода на обробку даних тощо) — не ставимо галочок за людину
    if (f.fields.some((x) => x.required && x.visible && (x.tag === "select" || x.type === "checkbox" || x.type === "radio"))) { lastReason = "required_choice"; continue; }
    const fills = kinds.filter((k) => k.k !== "other" && k.k !== "phone").map((k) => ({ ei: k.x.ei, kind: k.k }));
    return { ok: true, plan: { fi: f.fi, fills } };
  }
  return { ok: false, reason: lastReason };
}

export const CAPTCHA_RE = /g-recaptcha|recaptcha\/api\.js|hcaptcha|cf-turnstile|challenges\.cloudflare\.com|smartcaptcha|data-sitekey/i;
