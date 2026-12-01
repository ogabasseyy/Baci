/** Flake layout and motion for each CSS snow layer. */

export interface SnowLayer {
  /** Tile edge in px; also the distance fallen per loop. */
  tile: number;
  /** Fall speed in px per second, independent of screen refresh rate. */
  speed: number;
  /** Sideways drift at mid-loop, in px. */
  sway: number;
  /** Flakes as [x, y, radius] within the tile. */
  flakes: ReadonlyArray<readonly [number, number, number]>;
}

export const SNOW_LAYERS: readonly SnowLayer[] = [
  {
    tile: 430,
    speed: 70,
    sway: 18,
    flakes: [
      [37, 64, 1.75],
      [301, 322, 1.5],
    ],
  },
  {
    tile: 330,
    speed: 50,
    sway: -14,
    flakes: [
      [97, 41, 1.5],
      [279, 219, 1.25],
    ],
  },
  {
    tile: 270,
    speed: 35,
    sway: 10,
    flakes: [
      [14, 31, 0.75],
      [143, 193, 1],
    ],
  },
];
