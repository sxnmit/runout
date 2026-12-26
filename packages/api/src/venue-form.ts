// A venue (hall page) editor's form state and its conversions, shared by the web editor
// (apps/events/components/venues.tsx, through apps/events/lib/venue-form.ts) and the phone's
// (apps/mobile/app/venues/manage/hall/[id].tsx): a profile from the server becomes text
// fields, and the fields become the body the server checks (the domain's checkVenueProfile
// says what is wrong, by field). Browser-safe and pure: types and the domain's lists only.

import { TABLE_SIZES, WEEKDAYS, type DayHours, type TableSize } from "@runout/domain/venue-finder";
import type { VenueProfile, VenueProfileBody } from "./venue-finder-contract.ts";

export type DayForm = { open: boolean; from: string; to: string };

export type VenueForm = {
  name: string;
  addressLine: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
  latitude: string;
  longitude: string;
  timezone: string;
  days: DayForm[];
  tables: Record<TableSize, string>;
  /** One https address per line. */
  photos: string;
  phone: string;
  email: string;
  website: string;
  about: string;
};

export const blankForm = (timezone = "America/Toronto"): VenueForm => ({
  name: "",
  addressLine: "",
  city: "",
  region: "",
  postalCode: "",
  country: "CA",
  latitude: "",
  longitude: "",
  timezone,
  days: WEEKDAYS.map(() => ({ open: false, from: "12:00", to: "23:00" })),
  tables: { "9ft": "0", "8ft": "0", "7ft": "0", bar_box: "0" },
  photos: "",
  phone: "",
  email: "",
  website: "",
  about: "",
});

export function formOf(v: VenueProfile): VenueForm {
  return {
    name: v.name,
    addressLine: v.addressLine,
    city: v.city,
    region: v.region,
    postalCode: v.postalCode,
    country: v.country,
    latitude: v.latitude === null ? "" : String(v.latitude),
    longitude: v.longitude === null ? "" : String(v.longitude),
    timezone: v.timezone,
    days: WEEKDAYS.map((_, i) => {
      const d = v.hours[i];
      return d ? { open: true, from: d.open, to: d.close } : { open: false, from: "12:00", to: "23:00" };
    }),
    tables: Object.fromEntries(TABLE_SIZES.map((s) => [s, String(v.tables[s] ?? 0)])) as Record<TableSize, string>,
    photos: v.photos.join("\n"),
    phone: v.phone,
    email: v.email,
    website: v.website,
    about: v.about,
  };
}

/** A whole number from a box, or the text itself so the server names the field. */
const count = (raw: string): number | string => (/^\s*\d+\s*$/.test(raw) ? Number(raw) : raw);

export function bodyOf(f: VenueForm): VenueProfileBody {
  return {
    name: f.name,
    addressLine: f.addressLine,
    city: f.city,
    region: f.region,
    postalCode: f.postalCode,
    country: f.country,
    latitude: f.latitude.trim() === "" ? null : f.latitude.trim(),
    longitude: f.longitude.trim() === "" ? null : f.longitude.trim(),
    timezone: f.timezone,
    hours: f.days.map((d): DayHours => (d.open ? { open: d.from, close: d.to } : null)),
    tables: Object.fromEntries(TABLE_SIZES.map((s) => [s, count(f.tables[s])])),
    photos: f.photos
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean),
    phone: f.phone,
    email: f.email,
    website: f.website.trim(),
    about: f.about,
  };
}
