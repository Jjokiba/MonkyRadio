export interface RgPlace {
  id: string;
  title: string;
  country: string;
  /** [longitude, latitude] */
  geo: [number, number];
  /** Number of stations. */
  size: number;
}

export interface Station {
  id: string;
  title: string;
}

export interface ChannelDetails extends Station {
  website?: string;
}
