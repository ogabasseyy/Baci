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
      [37, 64, 2.25],
      [212, 17, 2],
      [389, 141, 2.25],
      [118, 233, 2],
      [301, 322, 2.25],
      [64, 397, 2],
    ],
  },
  {
    tile: 330,
    speed: 50,
    sway: -14,
    flakes: [
      [21, 187, 1.75],
      [97, 41, 2],
      [163, 262, 1.75],
      [208, 113, 1.5],
      [279, 219, 2],
      [301, 18, 1.5],
      [58, 311, 1.75],
    ],
  },
  {
    tile: 270,
    speed: 35,
    sway: 10,
    flakes: [
      [14, 31, 1],
      [89, 148, 1.25],
      [143, 67, 1],
      [231, 193, 1.25],
      [187, 251, 1],
      [52, 222, 1],
    ],
  },
];
