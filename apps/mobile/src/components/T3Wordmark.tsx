import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);
const PRODUCT_NAME = "Clankmate";

const STROKES = [
  {
    d: "M384 352H640A132 132 0 0 1 772 484V640A132 132 0 0 1 640 772H384A132 132 0 0 1 252 640V484A132 132 0 0 1 384 352Z",
    width: 60,
  },
  { d: "M512 352V262", width: 56 },
  { d: "M436 652Q512 698 588 652", width: 44 },
] as const;

export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const aspectRatio = 600 / 652;
  return (
    <Svg
      accessibilityLabel={PRODUCT_NAME}
      height={props.height}
      width={props.height * aspectRatio}
      viewBox="212 160 600 652"
    >
      {STROKES.map((stroke) => (
        <ThemedPath
          key={stroke.d}
          d={stroke.d}
          color={props.color}
          colorClassName={props.colorClassName}
          fill="none"
          stroke="currentColor"
          strokeWidth={stroke.width}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      <ThemedPath
        d="M460 222a52 52 0 1 0 104 0a52 52 0 1 0-104 0ZM368 540a52 52 0 1 0 104 0a52 52 0 1 0-104 0ZM552 540a52 52 0 1 0 104 0a52 52 0 1 0-104 0Z"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}
