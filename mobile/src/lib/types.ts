export type UserRole = 'family' | 'sitter';
export type Badge = 'email' | 'phone' | 'edu' | 'work_email' | 'video_id' | 'cpr' | 'first_aid';
export type AgeGroup = 'infant' | 'toddler' | 'preschool' | 'school_age';
export type CertificationKind = 'cpr' | 'first_aid';
export type ReviewStatus = 'pending' | 'approved' | 'rejected';

/** Your own account, from get_my_account(). Includes private fields — never show these to anyone else. */
export type Account = {
  id: string;
  role: UserRole;
  full_name: string;
  email_verified_at: string | null;
  phone_verified_at: string | null;
  edu_verified_at: string | null;
  work_email_verified_at: string | null;
  video_id_verified_at: string | null;
  photo_path: string | null;
  neighborhood_id: string | null;
  bio: string | null;
  hourly_rate: number | null;
  availability: string[];
  sitter: {
    experience_years: number;
    age_groups: AgeGroup[];
    languages: string[];
    faith: string | null;
    dietary_practices: string | null;
  } | null;
  family: {
    family_name: string;
    kids_ages: number[];
    pets: string | null;
    house_rules: string | null;
    special_needs: string | null;
  } | null;
  street_address: string | null;
  references: { name: string; email: string; confirmed: boolean }[];
  certifications: { id: string; kind: CertificationKind; status: ReviewStatus; uploaded_at: string }[];
  badges: Badge[];
  profile_complete: boolean;
  can_message: boolean;
  phone_verification_enabled: boolean;
};

/** A public profile card, from build_card() in the database. Contains no contact details or address. */
export type ProfileCard = {
  id: string;
  role: UserRole;
  display_name: string;
  photo_path: string | null;
  neighborhood: { id: string | null; name: string | null; city: string | null };
  hourly_rate: number | null;
  availability: string[];
  bio: string | null;
  badges: Badge[];
  sitter: {
    experience_years: number | null;
    age_groups: AgeGroup[] | null;
    languages: string[] | null;
    faith: string | null;
    dietary_practices: string | null;
    reference_count: number;
    confirmed_reference_count: number;
  } | null;
  family: {
    kids_ages: number[] | null;
    pets: string | null;
    house_rules: string | null;
    special_needs: string | null;
  } | null;
};

export type Neighborhood = { id: string; name: string; city: string };

/** How well a deck profile fits you, from fit_score() in the database. */
export type Fit = {
  score: number;
  miles: number | null;
  shared_slots: number;
  needed_slots: number;
  within_budget: boolean;
  kids_fit: boolean;
};

export type DeckCard = ProfileCard & { fit: Fit };

export type Match = {
  match_id: string;
  matched_at: string;
  card: ProfileCard;
  last_message: { body: string; from_me: boolean; created_at: string } | null;
};

/** A chat message. Blocked messages never reach the app. */
export type ChatMessage = {
  id: string;
  match_id: string | null;
  sender_id: string;
  recipient_id: string;
  body: string;
  status: 'delivered' | 'flagged';
  /** Safety tip for the recipient of a flagged message. */
  notice: string | null;
  created_at: string;
};

/** Optional swipe-deck filters. Unset fields mean "any". */
export type DeckFilters = {
  max_miles?: number;
  min_rate?: number;
  max_rate?: number;
  days?: string[];
  blocks?: string[];
  badges?: Badge[];
  fits_my_kids?: boolean; // families
  age_groups?: AgeGroup[]; // sitters
  no_pets?: boolean; // sitters
};
