export const MYINSTANTS_ORIGIN = 'https://www.myinstants.com';
export const VOICY_ORIGIN = 'https://www.voicy.network';
export const SOUND_QUERY_LIMIT = 100;

export type SoundProvider = 'myinstants' | 'voicy';

export interface OnlineSound {
  name: string;
  slug: string;
  sound: string;
}

export interface OnlineSoundPage {
  results: OnlineSound[];
  hasMore: boolean;
}
