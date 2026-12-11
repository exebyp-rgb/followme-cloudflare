import type { Business, Diagnosis } from "../types";
import { visibleProblems } from "./page";

/** Чек одного клієнта в ніші, грн: [звичайний, великий]. Орієнтир для власника, не обіцянка. */
export const NICHE_CHECK: Record<string, [number, number]> = {
  car_repair: [2500, 20000], tyres: [800, 6000], vet: [600, 8000], dentist: [1000, 30000], repair: [500, 5000],
  solar: [50000, 300000], kids: [2000, 10000], sauna: [1500, 10000], massage: [600, 3000], beauty: [500, 5000],
};

/** Сцена «як саме ви втрачаєте клієнта» — від першої особи клієнта, без звинувачень. */
const SCENE: Record<string, string> = {
  no_booking: "Вівторок, 21:40. Клієнт шукає, куди записатися на завтра. Дзвонити вже пізно, записатися онлайн у вас не можна. У сусіда є кнопка «Записатися» — за 20 секунд він уже там.",
  domain_dead: "Клієнт знаходить вас на Google-картах і натискає «Сайт». Сторінка не відкривається. Він вирішує, що ви закрилися, і повертається до списку.",
  site_not_found: "Клієнт натискає на картах посилання на ваш сайт — і бачить «сторінку не знайдено». Схоже, що ви закрилися. Наступний у списку — ваш конкурент.",
  ssl_invalid: "Клієнт відкриває ваш сайт, а браузер великими літерами пише «Небезпечно». Більшість людей тут же закривають сторінку.",
  phone_not_clickable: "Клієнт хоче подзвонити просто з сайту, натискає на номер — нічого. Переписувати цифри вручну лінь, і він дзвонить туди, де номер натискається.",
  no_mobile: "Клієнт відкриває ваш сайт з телефона: усе дрібне, треба розтягувати пальцями. Він здається на другому екрані.",
  no_contacts_on_site: "Клієнт на вашому сайті шукає, куди подзвонити чи написати, — і не знаходить. Він іде туди, де кнопка зв'язку на видноті.",
  no_hours: "Клієнт бачить вас на картах, але не знає, чи ви зараз працюєте. Ризикувати не хоче — обирає того, у кого написано «Відчинено».",
  no_messenger: "Клієнт не любить дзвонити — хоче просто написати у Viber. Кнопки немає, і він пише тому, у кого вона є.",
};

const fmt = (n: number) => n.toLocaleString("uk-UA").replace(/\s/g, "\u00a0");

export interface Pain { scene: string; check: [number, number]; perYear: number }

/** Найболючіша знахідка у вигляді сцени + скільки коштує один такий клієнт. */
export function painOf(biz: Business, d: Diagnosis): Pain | null {
  const p = visibleProblems(d).find((x) => SCENE[x.code]);
  if (!p) return null;
  const check = NICHE_CHECK[biz.niche] ?? [1000, 10000];
  return { scene: SCENE[p.code], check, perYear: check[0] * 12 };
}

export function painHtml(biz: Business, d: Diagnosis, esc: (s: string) => string): string {
  const pain = painOf(biz, d);
  if (!pain) return "";
  return `<section class="pain"><h2>Як це виглядає для клієнта</h2>
<p class="scene">${esc(pain.scene)}</p>
<div class="loss"><div>Один такий клієнт — це <b style="white-space:nowrap">${fmt(pain.check[0])}–${fmt(pain.check[1])}&nbsp;грн</b>.</div>
<div>Лише один на місяць — <b>${fmt(pain.perYear)} грн на рік</b>, які пішли до сусіда.</div></div>
<p class="note">І часто це саме той клієнт, що звик до швидкого сервісу й готовий платити більше.</p></section>`;
}

export const PLAN = { month: 490, year: 3900 };

export function planHtml(token: string, esc: (s: string) => string): string {
  return `<section class="offer"><h2>Жодного пропущеного клієнта — ${PLAN.month} грн на місяць</h2>
<p>Ваша сторінка запису: клієнт записується сам 24/7 з телефона, пише у Viber чи Telegram в один дотик, бачить години роботи й дорогу. Посилання ставимо в Google-карти та Instagram. Усе налаштуємо самі за день — від вас нічого вчити не треба.</p>
<ul class="plans"><li><b>${PLAN.month} грн/міс</b> · перший місяць безкоштовно</li><li><b>${fmt(PLAN.year)} грн за рік</b> · два місяці в подарунок</li></ul>
<form method="post" action="/r/${esc(token)}/interest"><input type="hidden" name="plan" value="start"><button class="btn" type="submit">Підключити — перший місяць безкоштовно</button></form>
<form method="post" action="/r/${esc(token)}/interest"><input type="hidden" name="plan" value="callback"><button class="btn alt" type="submit">Передзвоніть мені</button></form>
<p class="note">Нічого не списуємо автоматично. Оплата — рахунком на ФОП, лише після того, як побачите результат.</p></section>`;
}
