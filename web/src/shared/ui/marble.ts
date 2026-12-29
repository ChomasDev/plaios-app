/** The picture of a name: the same name always gives the same colours and shapes. Algorithm of boring-avatars' "marble" (MIT). */
export interface Marble {
  background: string;
  /** Two soft shapes over the background, each with its own colour and place. */
  shapes: readonly [MarbleShape, MarbleShape];
}

interface MarbleShape { color: string; transform: string }

const SIZE = 80;
const PALETTES = [
  ["#0B3C49", "#1B8A8F", "#7FD1C7", "#F2C14E", "#E4572E"],
  ["#F6511D", "#FFB400", "#7FB800", "#0D2C54", "#00A6ED"],
  ["#3D1E4F", "#8E3B76", "#E26D8A", "#F9B4A0", "#FFE3B3"],
  ["#1F3A2E", "#3F7D4E", "#A4C663", "#F0E68C", "#D9793D"],
  ["#1A237E", "#3F51D9", "#6EC3F4", "#F1F5FF", "#FF5A5F"],
  ["#2B2D42", "#5C7AA6", "#B7D0E2", "#EF8354", "#D64045"],
] as const;

export function marbleOf(name: string): Marble {
  const seed = hash(name);
  const colors = PALETTES[seed % PALETTES.length]!;
  const color = (index: number) => colors[(seed + index) % colors.length]!;
  // The original scales both shapes by the third one's factor.
  const scale = 1.2 + (seed * 3 % (SIZE / 20)) / 10;
  const shape = (index: number): MarbleShape => {
    const number = seed * (index + 1);
    const [x, y, turn] = [signed(number, SIZE / 10, 1), signed(number, SIZE / 10, 2), signed(number, 360, 1)];

    return { color: color(index), transform: `translate(${x} ${y}) rotate(${turn} ${SIZE / 2} ${SIZE / 2}) scale(${scale})` };
  };

  return { background: color(0), shapes: [shape(1), shape(2)] };
}

function hash(text: string): number {
  let sum = 0;
  for (let index = 0; index < text.length; index += 1) sum = ((sum << 5) - sum + text.charCodeAt(index)) | 0;

  return Math.abs(sum);
}

/** The sign comes from one digit of the number. */
function signed(number: number, range: number, digit: number): number {
  const value = number % range;

  return Math.floor((number / 10 ** digit) % 10) % 2 === 0 ? -value : value;
}
