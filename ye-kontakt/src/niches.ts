/** Ніші для першого прогону. payWeight 1..5 — здатність платити (середній чек бізнесу). */
export interface Niche {
  code: string;
  uk: string;
  osm: string[]; // Overpass filters
  google: string; // Places text query
  payWeight: number;
}

export const NICHES: Niche[] = [
  { code: "car_repair", uk: "СТО", osm: ['["shop"="car_repair"]'], google: "СТО ремонт авто", payWeight: 4 },
  { code: "tyres", uk: "Шиномонтаж", osm: ['["shop"="tyres"]'], google: "шиномонтаж", payWeight: 3 },
  { code: "vet", uk: "Ветклініки", osm: ['["amenity"="veterinary"]'], google: "ветеринарна клініка", payWeight: 4 },
  { code: "dentist", uk: "Стоматології", osm: ['["amenity"="dentist"]', '["healthcare"="dentist"]'], google: "стоматологія", payWeight: 5 },
  { code: "repair", uk: "Ремонт техніки", osm: ['["craft"="electronics_repair"]', '["shop"="mobile_phone"]["repair"]'], google: "ремонт техніки", payWeight: 2 },
  { code: "solar", uk: "Сонячні станції / генератори", osm: ['["craft"="electrician"]', '["shop"="energy"]'], google: "сонячні електростанції встановлення", payWeight: 5 },
  { code: "kids", uk: "Приватні садки / курси", osm: ['["amenity"="kindergarten"]["operator:type"="private"]', '["amenity"="language_school"]'], google: "приватний садок", payWeight: 4 },
  { code: "sauna", uk: "Лазні / бази відпочинку", osm: ['["leisure"="sauna"]', '["tourism"="chalet"]'], google: "лазня сауна", payWeight: 3 },
  { code: "massage", uk: "Масаж / фізіотерапія", osm: ['["shop"="massage"]', '["healthcare"="physiotherapist"]'], google: "масаж фізіотерапія", payWeight: 3 },
  { code: "beauty", uk: "Салони краси (контроль)", osm: ['["shop"="beauty"]', '["shop"="hairdresser"]'], google: "салон краси", payWeight: 3 },
];

export const CITIES = [
  "Київ", "Львів", "Дніпро", "Вінниця", "Житомир",
  "Біла Церква", "Бровари", "Ірпінь", "Умань", "Калуш", "Ковель",
];

export function nicheByCode(code: string): Niche | undefined {
  return NICHES.find((n) => n.code === code);
}
