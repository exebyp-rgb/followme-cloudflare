import { esc } from "./page";
import { t } from "../texts";
import { layout, type SiteOp } from "../site";

/** Головна сторінка odrazu.com.ua. */
export function renderHome(op: SiteOp): string {
  const contacts = [
    op.phone ? `<a class="btn" href="tel:${esc(op.phone)}">Подзвонити ${esc(op.phone)}</a>` : "",
    op.tgBot ? `<a class="btn alt" href="https://t.me/${esc(op.tgBot)}">Написати в Telegram</a>` : "",
    `<a class="btn alt" href="/contacts">Написати нам</a>`,
  ].join("");
  const hero = `<header class="hero"><div class="w"><h1>${esc(t("home.title"))}</h1><p>${esc(t("home.lead"))}</p></div></header>`;
  const body = `<section><h2>${esc(t("home.how.title"))}</h2><ol><li>${esc(t("home.how.1"))}</li><li>${esc(t("home.how.2"))}</li><li>${esc(t("home.how.3"))}</li></ol></section>
<section><h2>${esc(t("home.price.title"))}</h2><p class="price">${esc(t("home.price"))}</p><a class="btn alt" href="/example">${esc(t("home.example"))}</a></section>
<section><h2>${esc(t("home.contact.title"))}</h2><p>${esc(t("home.contact.text"))}</p>${contacts}</section>`;
  return layout(t("home.title"), body, op, { description: t("home.lead"), hero });
}
