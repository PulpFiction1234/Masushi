export interface BirthdayEligibility {
  birthday: string | null;
  withinWindow: boolean;
  eligibleNow: boolean;
  requirements: {
    hasBirthday: boolean;
  };
  window?: { start: string; end: string } | null;
  nextWindow?: { start: string; end: string } | null;
  discountPercent: number;
}
