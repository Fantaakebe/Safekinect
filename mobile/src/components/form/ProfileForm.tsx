import { View } from 'react-native';

import { AvailabilityGrid } from '@/components/form/AvailabilityGrid';
import { KidsAgesEditor } from '@/components/form/KidsAgesEditor';
import { NeighborhoodPicker } from '@/components/form/NeighborhoodPicker';
import { PhotoPicker } from '@/components/form/PhotoPicker';
import { ReferencesEditor, type ReferenceDraft } from '@/components/form/ReferencesEditor';
import { Banner, Chip, Field, Section } from '@/components/ui';
import { removeFile } from '@/lib/files';
import { AGE_GROUPS } from '@/lib/profileOptions';
import { supabase } from '@/lib/supabase';
import type { Account, AgeGroup, UserRole } from '@/lib/types';
import { isValidEmail } from '@/lib/validation';

export type FormState = {
  photo_path: string | null;
  neighborhood_id: string | null;
  hourly_rate: string;
  availability: string[];
  bio: string;
  // Sitter
  experience_years: string;
  age_groups: AgeGroup[];
  languages: string;
  faith: string;
  dietary_practices: string;
  references: ReferenceDraft[];
  // Family
  family_name: string;
  kids_ages: number[];
  pets: string;
  house_rules: string;
  special_needs: string;
  street_address: string;
};

export type SectionId = 'basics' | 'details' | 'about';

/** Page titles for setup; the edit screen shows all sections at once. */
export const SECTION_TITLES: Record<UserRole, Record<SectionId, string>> = {
  sitter: { basics: 'The basics', details: 'Experience & availability', about: 'About you' },
  family: { basics: 'The basics', details: 'Kids & schedule', about: 'About your family' },
};
export const SECTIONS: SectionId[] = ['basics', 'details', 'about'];

export function formFromAccount(a: Account): FormState {
  return {
    photo_path: a.photo_path,
    neighborhood_id: a.neighborhood_id,
    hourly_rate: a.hourly_rate != null ? String(a.hourly_rate) : '',
    availability: a.availability ?? [],
    bio: a.bio ?? '',
    experience_years: a.sitter ? String(a.sitter.experience_years) : '',
    age_groups: a.sitter?.age_groups ?? [],
    languages: (a.sitter?.languages ?? []).join(', '),
    faith: a.sitter?.faith ?? '',
    dietary_practices: a.sitter?.dietary_practices ?? '',
    references: a.references.map((r) => ({ name: r.name, email: r.email, confirmed: r.confirmed })),
    family_name: a.family?.family_name ?? '',
    kids_ages: a.family?.kids_ages ?? [],
    pets: a.family?.pets ?? '',
    house_rules: a.family?.house_rules ?? '',
    special_needs: a.family?.special_needs ?? '',
    street_address: a.street_address ?? '',
  };
}

const wholeNumber = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : NaN);

/** Returns the first problem in a section, worded for the user, or null. */
export function validateSection(role: UserRole, section: SectionId, f: FormState): string | null {
  if (section === 'basics') {
    if (!f.photo_path) return role === 'family' ? 'Please add a family or home photo.' : 'Please add a photo of yourself.';
    if (role === 'family' && !f.family_name.trim()) return 'Please enter your family name.';
    if (!f.neighborhood_id) return 'Please choose your neighborhood.';
    if (role === 'family' && f.street_address.trim().length < 5) return 'Please enter your street address. Only you can see it.';
    if (role === 'sitter') {
      const rate = wholeNumber(f.hourly_rate);
      if (!(rate >= 10 && rate <= 150)) return 'Please enter an hourly rate between $10 and $150.';
    }
  }
  if (section === 'details') {
    if (role === 'sitter') {
      const years = wholeNumber(f.experience_years);
      if (!(years >= 0 && years <= 60)) return 'Please enter your years of experience (0 is fine).';
      if (f.age_groups.length === 0) return 'Please choose at least one age range.';
    } else {
      if (f.kids_ages.length === 0) return 'Please add at least one child.';
      const rate = wholeNumber(f.hourly_rate);
      if (!(rate >= 10 && rate <= 150)) return 'Please enter the hourly rate you offer ($10–$150).';
    }
    if (f.availability.length === 0) {
      return role === 'sitter' ? 'Please pick at least one time you’re available.' : 'Please pick at least one time you need care.';
    }
  }
  if (section === 'about' && role === 'sitter') {
    for (const [i, r] of f.references.entries()) {
      if (!r.name.trim()) return `Please add a name for reference ${i + 1}, or remove it.`;
      if (!isValidEmail(r.email)) return `Please check the email for reference ${i + 1}.`;
    }
  }
  return null;
}

export function validateAll(role: UserRole, f: FormState): string | null {
  for (const s of SECTIONS) {
    const problem = validateSection(role, s, f);
    if (problem) return problem;
  }
  return null;
}

/** Saves through the database's save_my_profile(), then removes a replaced photo. */
export async function saveProfile(role: UserRole, f: FormState, previousPhotoPath: string | null): Promise<void> {
  const shared = {
    photo_path: f.photo_path,
    neighborhood_id: f.neighborhood_id,
    hourly_rate: wholeNumber(f.hourly_rate),
    availability: f.availability,
    bio: f.bio.trim() || null,
  };
  const payload =
    role === 'sitter'
      ? {
          ...shared,
          experience_years: wholeNumber(f.experience_years),
          age_groups: f.age_groups,
          languages: f.languages.split(',').map((l) => l.trim()).filter(Boolean),
          faith: f.faith.trim() || null,
          dietary_practices: f.dietary_practices.trim() || null,
          references: f.references.map((r) => ({ name: r.name.trim(), email: r.email.trim() })),
        }
      : {
          ...shared,
          family_name: f.family_name.trim(),
          kids_ages: f.kids_ages,
          pets: f.pets.trim() || null,
          house_rules: f.house_rules.trim() || null,
          special_needs: f.special_needs.trim() || null,
          street_address: f.street_address.trim(),
        };

  const { error } = await supabase.rpc('save_my_profile', { p: payload });
  if (error) throw error;

  if (previousPhotoPath && previousPhotoPath !== f.photo_path) {
    await removeFile('profile-photos', previousPhotoPath).catch(() => undefined);
  }
}

type Props = {
  role: UserRole;
  userId: string;
  displayName: string;
  sections: SectionId[];
  value: FormState;
  onChange: (patch: Partial<FormState>) => void;
  showSectionTitles?: boolean;
};

export function ProfileForm({ role, userId, displayName, sections, value: f, onChange, showSectionTitles }: Props) {
  const isSitter = role === 'sitter';
  const show = (s: SectionId) => sections.includes(s);
  const title = (s: SectionId) => (showSectionTitles ? SECTION_TITLES[role][s] : undefined);

  return (
    <View style={{ gap: 24 }}>
      {show('basics') ? (
        <View style={{ gap: 16 }}>
          {title('basics') ? <Section title={title('basics')!}>{null}</Section> : null}
          <Section
            title={isSitter ? 'Your photo' : 'Family or home photo'}
            hint={isSitter ? 'A clear, friendly photo of your face.' : undefined}
          >
            {!isSitter ? (
              <Banner
                tone="info"
                message="Please don’t upload photos that show your children’s faces. A photo of the parents, your home, or your street works great."
              />
            ) : null}
            <PhotoPicker userId={userId} name={displayName} value={f.photo_path} onChange={(photo_path) => onChange({ photo_path })} />
          </Section>

          {!isSitter ? (
            <Field
              label="Family name"
              placeholder="e.g. The Nguyen family"
              value={f.family_name}
              onChangeText={(family_name) => onChange({ family_name })}
              autoCapitalize="words"
            />
          ) : null}

          <Section title="Neighborhood">
            <NeighborhoodPicker value={f.neighborhood_id} onChange={(neighborhood_id) => onChange({ neighborhood_id })} />
          </Section>

          {!isSitter ? (
            <Section title="Street address" hint="Private. Never shown to anyone — other users only see your neighborhood.">
              <Field
                label="Street address"
                placeholder="123 Main St, Apt 4"
                value={f.street_address}
                onChangeText={(street_address) => onChange({ street_address })}
                autoComplete="street-address"
                textContentType="fullStreetAddress"
              />
            </Section>
          ) : (
            <Field
              label="Hourly rate ($)"
              placeholder="e.g. 25"
              value={f.hourly_rate}
              onChangeText={(t) => onChange({ hourly_rate: t.replace(/\D/g, '').slice(0, 3) })}
              keyboardType="number-pad"
            />
          )}
        </View>
      ) : null}

      {show('details') ? (
        <View style={{ gap: 16 }}>
          {title('details') ? <Section title={title('details')!}>{null}</Section> : null}
          {isSitter ? (
            <>
              <Field
                label="Years of babysitting experience"
                placeholder="e.g. 3"
                value={f.experience_years}
                onChangeText={(t) => onChange({ experience_years: t.replace(/\D/g, '').slice(0, 2) })}
                keyboardType="number-pad"
              />
              <Section title="Kids’ ages you’re comfortable with">
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {AGE_GROUPS.map((g) => (
                    <Chip
                      key={g.id}
                      label={g.label}
                      selected={f.age_groups.includes(g.id)}
                      onPress={() =>
                        onChange({
                          age_groups: f.age_groups.includes(g.id)
                            ? f.age_groups.filter((x) => x !== g.id)
                            : [...f.age_groups, g.id],
                        })
                      }
                    />
                  ))}
                </View>
              </Section>
            </>
          ) : (
            <>
              <Section title="Your kids" hint="Ages only — no names needed.">
                <KidsAgesEditor value={f.kids_ages} onChange={(kids_ages) => onChange({ kids_ages })} />
              </Section>
              <Field
                label="Hourly rate you offer ($)"
                placeholder="e.g. 25"
                value={f.hourly_rate}
                onChangeText={(t) => onChange({ hourly_rate: t.replace(/\D/g, '').slice(0, 3) })}
                keyboardType="number-pad"
              />
              <Field
                label="Pets (optional)"
                placeholder="e.g. One friendly dog"
                value={f.pets}
                onChangeText={(pets) => onChange({ pets })}
              />
            </>
          )}
          <Section
            title={isSitter ? 'When you’re available' : 'When you need care'}
            hint="Tap each day and time that applies."
          >
            <AvailabilityGrid value={f.availability} onChange={(availability) => onChange({ availability })} />
          </Section>
        </View>
      ) : null}

      {show('about') ? (
        <View style={{ gap: 16 }}>
          {title('about') ? <Section title={title('about')!}>{null}</Section> : null}
          <Field
            label={isSitter ? 'About you' : 'About your family'}
            placeholder={
              isSitter
                ? 'What do you love about babysitting? What are kids like with you?'
                : 'Tell sitters about your family and what you’re looking for.'
            }
            value={f.bio}
            onChangeText={(bio) => onChange({ bio })}
            multiline
            maxLength={1000}
          />
          {isSitter ? (
            <>
              <Section
                title="References (optional)"
                hint="Past families or employers. Their emails stay private. They show as “not confirmed” until we add reference confirmation."
              >
                <ReferencesEditor value={f.references} onChange={(references) => onChange({ references })} />
              </Section>
              <Section title="Optional details" hint="Share only what you’re comfortable with.">
                <Field
                  label="Languages"
                  placeholder="e.g. English, Spanish"
                  value={f.languages}
                  onChangeText={(languages) => onChange({ languages })}
                />
                <Field label="Faith" value={f.faith} onChangeText={(faith) => onChange({ faith })} maxLength={100} />
                <Field
                  label="Dietary practices"
                  placeholder="e.g. Vegetarian, Halal, Kosher"
                  value={f.dietary_practices}
                  onChangeText={(dietary_practices) => onChange({ dietary_practices })}
                  maxLength={200}
                />
              </Section>
            </>
          ) : (
            <>
              <Field
                label="House rules (optional)"
                placeholder="e.g. Shoes off inside, limited screen time"
                value={f.house_rules}
                onChangeText={(house_rules) => onChange({ house_rules })}
                multiline
                maxLength={1000}
              />
              <Field
                label="Special needs (optional)"
                placeholder="Allergies, medical needs, or anything a sitter should know"
                value={f.special_needs}
                onChangeText={(special_needs) => onChange({ special_needs })}
                multiline
                maxLength={1000}
              />
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}
