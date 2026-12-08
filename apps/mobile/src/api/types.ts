import type { PlanetId } from '../astro/names';

export type Role = 'user' | 'astrologer' | 'moderator';
export type Access = 'locked' | 'pending' | 'unlocked';

export interface User {
  id: string;
  role: Role;
  email: string;
  displayName: string;
  locale: 'en' | 'hi';
  playAccountId: string;
}

export interface Session {
  user: User;
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface Position {
  lon: number;
  sign: number;
  degInSign: number;
  nakshatra: number;
  pada: number;
}

export interface PlanetPosition extends Position {
  id: PlanetId;
  house: number;
  retrograde: boolean;
  speedDegPerDay: number;
  navamsaSign: number;
}

export interface ChartCalc {
  version: string;
  input: { birthUtc: string; lat: number; lon: number; timezone: string; utcOffsetMinutes: number };
  ayanamsaDeg: number;
  lagna: Position & { navamsaSign: number };
  planets: PlanetPosition[];
  houses: { house: number; sign: number; planets: PlanetId[] }[];
  dasha: {
    birthLord: PlanetId;
    balanceYears: number;
    periods: { lord: PlanetId; start: string; end: string; antar: { lord: PlanetId; start: string; end: string }[] }[];
  };
}

export interface Kundali {
  id: string;
  name: string;
  gender: string;
  birthDate: string;
  birthTime: string;
  placeLabel: string;
  lat: number;
  lon: number;
  timezone: string;
  utcOffsetMinutes: number;
  createdAt: string;
  calc: ChartCalc;
  report: { access: Access };
}

export interface KundaliSummary {
  id: string;
  name: string;
  birthDate: string;
  placeLabel: string;
  createdAt: string;
  lagnaSign: number;
  moonSign: number;
  report: { access: Access };
}

export interface City {
  id: number;
  name: string;
  admin1Name: string;
  countryCode: string;
  countryName: string;
  lat: number;
  lon: number;
  timezone: string;
  population: number;
}

export interface PlaceResolution {
  city: City;
  label: string;
  timezone: string;
  status: 'ok' | 'ambiguous' | 'nonexistent';
  options: { choice: 'earlier' | 'later' | 'only'; utc: string; offsetMinutes: number; offsetLabel: string; abbreviation: string }[];
}

export interface AstrologerProfile {
  id: string;
  displayName: string;
  bio: string;
  languages: string[];
  specialties: string[];
  experienceYears: number;
  status: 'pending' | 'approved' | 'rejected' | 'suspended';
  isOnline: boolean;
  reviewNote: string | null;
  nextSlot?: string | null;
  email?: string;
}

export interface Slot {
  id: string;
  startsAt: string;
  endsAt: string;
  status?: string;
}

export interface Booking {
  id: string;
  status: 'requested' | 'confirmed' | 'declined' | 'cancelled' | 'completed';
  topic: string;
  startsAt: string;
  endsAt: string;
  astrologerId: string;
  astrologerName: string;
  clientName: string;
}

export interface ChatMessage {
  id: number;
  mine: boolean;
  body: string;
  createdAt: string;
}

export interface AbuseReport {
  id: string;
  targetType: string;
  targetId: string;
  reason: string;
  status: string;
  createdAt?: string;
  content?: unknown;
}

export interface PrepareResult {
  access: Access;
  productId: string;
  obfuscatedAccountId: string;
  obfuscatedProfileId: string;
}

export interface VerifyResult {
  status: 'unlocked' | 'pending' | 'canceled' | 'refunded' | 'duplicate';
  consumed: boolean;
}
