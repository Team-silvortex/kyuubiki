/** Keep quarter turns exact so orthogonal construction does not introduce coordinate drift. */
export function rotationCoefficients(angleDegrees: number) {
  const degrees = angleDegrees % 360;
  const quarter = degrees / 90;
  const quadrant = ((quarter % 4) + 4) % 4;
  return {
    degrees,
    cosine: Number.isInteger(quarter) ? [1, 0, -1, 0][quadrant] : Math.cos(degrees * Math.PI / 180),
    sine: Number.isInteger(quarter) ? [0, 1, 0, -1][quadrant] : Math.sin(degrees * Math.PI / 180),
  };
}
