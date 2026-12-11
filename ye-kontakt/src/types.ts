export type Source = "osm" | "google" | "manual";

export interface Business {
  id: string; // stable: `${source}:${sourceId}`
  source: Source;
  sourceId: string;
  niche: string;
  city: string;
  name: string;
  website?: string;
  phone?: string;
  email?: string;
  address?: string;
  rating?: number;
  reviewsCount?: number;
  /** Google: чи вказані години роботи (undefined = невідомо) */
  hasHours?: boolean;
  /** extra links the source itself gives (e.g. OSM contact:instagram) */
  links?: string[];
}

export type Severity = 1 | 2 | 3; // 3 = клієнти губляться прямо зараз

export interface Problem {
  code: string;
  severity: Severity;
  /** коротко, українською, для листа */
  text: string;
  /** чи можемо виправити повністю на своєму боці */
  fixableByUs: boolean;
}

export interface Contacts {
  emails: string[];
  phones: string[];
  socials: Partial<Record<SocialKind, string[]>>;
  booking: string[]; // знайдені провайдери онлайн-запису
  telephony: string[]; // колтрекінг / телефонія (Binotel, Ringostat)
  hasForm: boolean;
}

export type SocialKind =
  | "instagram" | "tiktok" | "facebook" | "linkedin" | "youtube"
  | "telegram" | "viber" | "whatsapp";

export interface SiteFetch {
  requestedUrl: string;
  finalUrl: string;
  status: number; // 0 = network error
  ms: number;
  /** тільки для https: чи веде http:// на https:// (null = не перевіряли) */
  httpRedirectsToHttps?: boolean | null;
  headers: Record<string, string>;
  html: string;
  error?: string;
}

export interface Diagnosis {
  businessId: string;
  problems: Problem[];
  contacts: Contacts;
  /** 0..100, ≥60 → пропонуємо перехід на сучасну систему */
  outdatedScore: number;
  /** уже користується сучасним сервісом запису/CRM → конкурент присутній */
  competitorPresent: boolean;
  reachable: boolean; // є email або форма
  /** HTML сайту реально прочитано */
  siteRead?: boolean;
  offer: OfferCode;
}

export type OfferCode = "none" | "quick_fix" | "full_fix" | "modernize" | "monitor";
