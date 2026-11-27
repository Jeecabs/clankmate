import {
  CLANKMATE_MARK_PATH,
  CLANKMATE_WORDMARK_GLYPHS,
  CLANKMATE_WORDMARK_HEIGHT,
  CLANKMATE_WORDMARK_WIDTH,
} from "@t3tools/shared/clankmate-brand";
import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);
const PRODUCT_NAME = "Clankmate";

type WordmarkProps = {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
};

export function T3Wordmark({ height, color, colorClassName }: WordmarkProps) {
  return (
    <Svg accessibilityLabel={PRODUCT_NAME} height={height} width={height} viewBox="0 0 32 32">
      <ThemedPath
        d={CLANKMATE_MARK_PATH}
        color={color}
        colorClassName={colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}

export function ClankmateWordmark({ height, color, colorClassName }: WordmarkProps) {
  return (
    <Svg
      accessibilityLabel={PRODUCT_NAME}
      height={height}
      width={(height * CLANKMATE_WORDMARK_WIDTH) / CLANKMATE_WORDMARK_HEIGHT}
      viewBox={`0 0 ${CLANKMATE_WORDMARK_WIDTH} ${CLANKMATE_WORDMARK_HEIGHT}`}
    >
      {CLANKMATE_WORDMARK_GLYPHS.map(({ x, path }) => (
        <ThemedPath
          key={x}
          transform={`translate(${x} 0)`}
          d={path}
          color={color}
          colorClassName={colorClassName}
          fill="currentColor"
          fillRule="evenodd"
        />
      ))}
    </Svg>
  );
}
