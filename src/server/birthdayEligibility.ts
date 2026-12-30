import supabaseAdmin from './supabase';
import {
  BIRTHDAY_DISCOUNT_PERCENT,
  BIRTHDAY_COUPON_CODE,
  getBirthdayWindow,
  getNextBirthdayWindow,
  isWithinBirthdayWindow,
  normalizeDateToBirthdayZone,
} from '@/utils/birthday';

export type BirthdayEligibilityResult = {
  birthday: string | null;
  withinWindow: boolean;
  eligibleNow: boolean;
  requirements: {
    hasBirthday: boolean;
  };
  window?: { start: string; end: string } | null;
  nextWindow?: { start: string; end: string } | null;
  discountPercent: number;
};

export const computeBirthdayEligibility = async (
  userId: string,
  reference: Date = new Date(),
): Promise<BirthdayEligibilityResult> => {
  const { data: profileData, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('birthday')
    .eq('id', userId)
    .maybeSingle();

  if (profileError) {
    throw profileError;
  }

  const birthday: string | null = profileData?.birthday ?? null;
  const referenceNormalized = normalizeDateToBirthdayZone(reference);
  const withinWindow = birthday ? isWithinBirthdayWindow(birthday, referenceNormalized) : false;

  const windowRaw = birthday ? getBirthdayWindow(birthday, referenceNormalized) : null;
  const nextWindowRaw = birthday ? getNextBirthdayWindow(birthday, referenceNormalized) : null;

  const hasBirthday = Boolean(birthday);
  const eligibleNow = hasBirthday && withinWindow;

  const serializeWindow = (win: typeof windowRaw) =>
    win
      ? {
          start: win.start.toISOString(),
          end: win.end.toISOString(),
        }
      : null;

  return {
    birthday,
    withinWindow,
    eligibleNow,
    requirements: {
      hasBirthday,
    },
    window: serializeWindow(windowRaw),
    nextWindow: serializeWindow(nextWindowRaw),
    discountPercent: BIRTHDAY_DISCOUNT_PERCENT,
  };
};

export { BIRTHDAY_COUPON_CODE };
