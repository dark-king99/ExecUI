/** Is the difference between two rates more than chance? (two-proportion z-test) */

/** P(Z < z) for a standard normal (Abramowitz & Stegun 26.2.17). */
function normalCdf(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z > 0 ? 1 - p : p;
}

export const MIN_VISITORS = 100;
export const WIN_CONFIDENCE = 95;
export const rate = (done, seen) => (seen > 0 ? +((done / seen) * 100).toFixed(2) : null);

/**
 * Compare a challenger with the control: { lift, confidence, decided }.
 * `lift` is relative (2% → 3% is +50). `decided` needs 95% confidence and at
 * least 100 visitors on each side.
 */
export function compare(control, challenger) {
  const [n1, n2] = [control.visitors, challenger.visitors];
  if (!n1 || !n2) return { lift: null, confidence: null, decided: false };
  const [p1, p2] = [control.conversions / n1, challenger.conversions / n2];
  const pooled = (control.conversions + challenger.conversions) / (n1 + n2);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / n1 + 1 / n2));
  const confidence = se ? Math.max(0, Math.min(99.9, +((2 * normalCdf(Math.abs(p2 - p1) / se) - 1) * 100).toFixed(1))) : 0;
  return {
    lift: p1 ? +(((p2 - p1) / p1) * 100).toFixed(1) : null,
    confidence,
    decided: confidence >= WIN_CONFIDENCE && Math.min(n1, n2) >= MIN_VISITORS,
  };
}
