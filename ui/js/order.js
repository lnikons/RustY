// Weighted shuffle: every order is random, songs not heard for a while are a little more likely to come early.

/** The most a song's chances can grow, for each choice in the settings. */
export const CAPS = { off: 0, small: 0.225, medium: 0.55, full: 0.95 };
const LONG_AGO = 24 * 30; // hours after which a song counts as not heard for a long time

/** 0 for a song that has just played … 1 for one that played a month ago or never. Grows fast at first, then slower. */
export const longing = (hours) => (hours === Infinity ? 1 : Math.min(1, Math.log1p(Math.max(0, hours)) / Math.log1p(LONG_AGO)));
export const weight = (hours, cap) => 1 + cap * longing(hours);

/**
 * A song's random place: sorting by these draws picks songs one by one with chances in proportion to their weights
 * (exponential races). They have no memory, so songs that arrive while the list already plays can join it fairly:
 * their draws simply start from the place reached so far.
 */
export const draw = (w, from = 0, random = Math.random) => from - Math.log(1 - random()) / w;
