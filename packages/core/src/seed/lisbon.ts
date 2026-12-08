import type { BudgetCategory, Expense, Item, Leg, Traveler, Trip, WeatherDay } from "../types";

const T = "lisbon-demo";
const now = "2027-03-01T00:00:00Z";

export const lisbonTrip: Trip = {
  id: T,
  name: "Lisbon long weekend",
  start: "2027-04-09",
  end: "2027-04-13",
  homeCurrency: "USD",
  pace: "balanced",
  interests: ["food", "history", "viewpoints"],
};

export const lisbonTravelers: Traveler[] = [
  { id: "t1", tripId: T, name: "Alex", ageGroup: "adult", needs: [] },
  { id: "t2", tripId: T, name: "Sam", ageGroup: "adult", needs: ["vegetarian"] },
];

export const lisbonLeg: Leg = {
  id: "leg1", tripId: T, placeName: "Lisbon, Portugal", lat: 38.7223, lon: -9.1393,
  tz: "Europe/Lisbon", country: "PT", arrive: "2027-04-09", depart: "2027-04-13", order: 0,
};

const base = { tripId: T, legId: "leg1", source: "manual" as const, updatedAt: now };

export const lisbonItems: Item[] = [
  { ...base, id: "i1", type: "lodging", title: "Check in: Alfama apartment", startTs: "2027-04-09T15:00", endTs: "2027-04-13T11:00", lat: 38.7110, lon: -9.1300 },
  { ...base, id: "i2", type: "meal", title: "Dinner at Taberna da Rua das Flores", startTs: "2027-04-09T19:30", endTs: "2027-04-09T21:00", lat: 38.7105, lon: -9.1425 },
  { ...base, id: "i3", type: "activity", title: "Castelo de São Jorge", startTs: "2027-04-10T09:30", endTs: "2027-04-10T11:30", lat: 38.7139, lon: -9.1335, hours: { "0": ["09:00", "18:30"], "1": ["09:00", "18:30"], "2": ["09:00", "18:30"], "3": ["09:00", "18:30"], "4": ["09:00", "18:30"], "5": ["09:00", "18:30"], "6": ["09:00", "18:30"] } },
  { ...base, id: "i4", type: "activity", title: "Belém Tower & Pastéis de Belém", startTs: "2027-04-10T13:00", endTs: "2027-04-10T15:30", lat: 38.6916, lon: -9.2160 },
  { ...base, id: "i5", type: "activity", title: "LX Factory wander", startTs: "2027-04-10T16:00", endTs: "2027-04-10T17:30", lat: 38.7035, lon: -9.1780 },
  { ...base, id: "i6", type: "activity", title: "Day trip: Sintra (Pena Palace)", startTs: "2027-04-11T09:00", endTs: "2027-04-11T17:00", lat: 38.7876, lon: -9.3906 },
  { ...base, id: "i7", type: "free", title: "Unscheduled — rest / wander Alfama", startTs: "2027-04-12T10:00", endTs: "2027-04-12T13:00" },
  { ...base, id: "i8", type: "activity", title: "Fado evening in Alfama", startTs: "2027-04-12T20:30", endTs: "2027-04-12T22:30", lat: 38.7114, lon: -9.1290 },
];

export const lisbonCategories: BudgetCategory[] = [
  { id: "c1", tripId: T, name: "Lodging", targetAmount: 480 },
  { id: "c2", tripId: T, name: "Food", targetAmount: 320 },
  { id: "c3", tripId: T, name: "Activities", targetAmount: 150 },
  { id: "c4", tripId: T, name: "Transport", targetAmount: 120 },
];

export const lisbonExpenses: Expense[] = [
  { id: "e1", tripId: T, itemId: "i1", category: "Lodging", amount: 410, currency: "EUR", isEstimate: false },
  { id: "e2", tripId: T, itemId: "i2", category: "Food", amount: 50, currency: "EUR", isEstimate: true },
  { id: "e3", tripId: T, itemId: "i3", category: "Activities", amount: 30, currency: "EUR", isEstimate: true },
  { id: "e4", tripId: T, itemId: "i6", category: "Activities", amount: 60, currency: "EUR", isEstimate: true },
];

export const lisbonWeather: WeatherDay[] = [
  { date: "2027-04-09", hi: 20, lo: 13, precipMm: 0.5, precipProb: 15, source: "climate-normal" },
  { date: "2027-04-10", hi: 21, lo: 13, precipMm: 1.5, precipProb: 30, source: "climate-normal" },
  { date: "2027-04-11", hi: 19, lo: 12, precipMm: 4, precipProb: 45, source: "climate-normal" },
  { date: "2027-04-12", hi: 22, lo: 14, precipMm: 0.2, precipProb: 10, source: "climate-normal" },
  { date: "2027-04-13", hi: 22, lo: 14, precipMm: 0, precipProb: 10, source: "climate-normal" },
];

export const lisbonFx = { EUR: 1.08, USD: 1 };
