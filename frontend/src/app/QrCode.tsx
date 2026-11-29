/**
 * Purpose: Draws a QR code as inline SVG.
 * Responsibilities: Encode a string with uqr and render its dark modules as one SVG path.
 * Public APIs: QrCode
 * Dependencies: uqr, react
 * Notes: Rendered entirely client-side from React elements (no innerHTML), always dark-on-white so
 *        phone cameras read it in either theme mode.
 */
import { useMemo, type JSX } from "react";
import { encode } from "uqr";

export function QrCode(props: { readonly value: string; readonly label: string }): JSX.Element {
  const { size, path } = useMemo(() => {
    const qr = encode(props.value, { ecc: "M", border: 2 });
    const parts: string[] = [];
    qr.data.forEach((row, y) => {
      row.forEach((dark, x) => {
        if (dark) {
          parts.push(`M${String(x)} ${String(y)}h1v1h-1z`);
        }
      });
    });
    return { size: qr.size, path: parts.join("") };
  }, [props.value]);
  return (
    <svg className="qr-code" role="img" aria-label={props.label} viewBox={`0 0 ${String(size)} ${String(size)}`} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
}
