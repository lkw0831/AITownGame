export type CinemaMediaKind = 'movie' | 'series';

export interface CinemaEpisodeItem {
  id: string;
  mediaId: string;
  season: number;
  episode: number;
  title: string;
  fileName: string;
  openlistPath: string;
  subtitlePath: string;
  sizeBytes: number;
}

export interface CinemaMediaItem {
  id: string;
  kind: CinemaMediaKind;
  title: string;
  year: string;
  score: number | null;
  genres: string;
  overview: string;
  posterPath: string;
  folderPath: string;
  episodes: CinemaEpisodeItem[];
  updatedAt: number;
}

export interface CinemaPublicConfig {
  enabled: boolean;
  baseUrl: string;
  username: string;
  hasPassword: boolean;
  hasToken: boolean;
  moviePaths: string;
  tvPaths: string;
  musicPaths: string;
  ffmpegAvailable: boolean;
  syncing: boolean;
  lastSyncAt: number;
  lastSyncError: string;
  itemCount: number;
  musicTrackCount: number;
}

export interface CinemaCatalogResponse {
  configured: boolean;
  ffmpegAvailable: boolean;
  syncing: boolean;
  lastSyncAt: number;
  lastSyncError: string;
  items: CinemaMediaItem[];
}

export interface CinemaBrowseEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
}
